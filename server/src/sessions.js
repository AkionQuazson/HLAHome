import crypto from 'node:crypto';
import { HttpError } from './validate.js';

export const COOKIE_NAME = 'hla_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, renewed while in use

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function sessionStore(db, { now = () => Date.now() } = {}) {
  const insert = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)',
  );
  const find = db.prepare(`
    SELECT s.token_hash, s.expires_at, u.id, u.username, u.display_name, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`);
  const setExpiry = db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?');
  const remove = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeAll = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const removeOthers = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
  const purge = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  return {
    create(userId, userAgent = '') {
      purge.run(now());
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = now() + SESSION_TTL_MS;
      insert.run(hashToken(token), userId, expiresAt, String(userAgent).slice(0, 200));
      return { token, expiresAt };
    },

    // Returns the signed-in user for a cookie token, or null. A session with
    // less than half its lifetime left is extended (renewedUntil is set).
    lookup(token) {
      if (!token) return null;
      const tokenHash = hashToken(token);
      const row = find.get(tokenHash);
      if (!row) return null;
      if (row.expires_at <= now()) {
        remove.run(tokenHash);
        return null;
      }
      let renewedUntil = null;
      if (row.expires_at - now() < SESSION_TTL_MS / 2) {
        renewedUntil = now() + SESSION_TTL_MS;
        setExpiry.run(renewedUntil, tokenHash);
      }
      return {
        tokenHash,
        renewedUntil,
        user: {
          id: row.id,
          username: row.username,
          displayName: row.display_name,
          createdAt: row.created_at,
        },
      };
    },

    end: (tokenHash) => remove.run(tokenHash),
    endAll: (userId) => removeAll.run(userId),
    endOthers: (userId, tokenHash) => removeOthers.run(userId, tokenHash),
  };
}

export function readCookie(req, name) {
  const header = req.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

// The cookie is scoped to the whole site (path /), so every game and tool
// under homelightarchive.com sees the same login.
export function cookieOptions(secure, expiresAt) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    ...(expiresAt && { expires: new Date(expiresAt) }),
  };
}

// Sets req.user (or null) on every request and renews the cookie when the
// session was extended.
export function attachSession(sessions, { secure }) {
  return (req, res, next) => {
    const found = sessions.lookup(readCookie(req, COOKIE_NAME));
    req.user = found?.user ?? null;
    req.sessionTokenHash = found?.tokenHash ?? null;
    if (found?.renewedUntil) {
      res.cookie(COOKIE_NAME, readCookie(req, COOKIE_NAME), cookieOptions(secure, found.renewedUntil));
    }
    next();
  };
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  next();
}

// Cross-site request forgery guard for anything that changes data. The cookie
// is SameSite=Lax already; on top of that, writes must be JSON (which a plain
// HTML form on another site can't send) and, when the browser says where the
// request came from, it must be this site or one listed in HLA_ORIGINS.
export function sameOriginWrites(allowedOrigins = []) {
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('Origin');
    if (origin && origin !== 'null') {
      let host = null;
      try {
        host = new URL(origin).host;
      } catch {
        // Unparseable origin: treated as foreign below.
      }
      if (host !== req.get('Host') && !allowedOrigins.includes(origin)) {
        return next(new HttpError(403, 'Requests from other sites are not allowed'));
      }
    }
    if (!req.is('application/json')) {
      return next(new HttpError(415, 'Send the request body as JSON'));
    }
    next();
  };
}

// Counts failures (wrong passwords, sign-ups) per key and blocks a key that
// has too many inside the window.
export function failureLimiter({ max, windowMs, now = () => Date.now() }) {
  const hits = new Map();
  const current = (key) => {
    const entry = hits.get(key);
    if (entry && entry.resetAt <= now()) {
      hits.delete(key);
      return null;
    }
    return entry;
  };
  return {
    blocked: (key) => (current(key)?.count ?? 0) >= max,
    record(key) {
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.resetAt <= now()) hits.delete(k);
      }
      const entry = current(key) ?? { count: 0, resetAt: now() + windowMs };
      entry.count += 1;
      hits.set(key, entry);
    },
    clear: (key) => hits.delete(key),
  };
}
