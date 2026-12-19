import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { HttpError, displayName, password, username } from '../validate.js';
import { COOKIE_NAME, cookieOptions, failureLimiter, requireUser } from '../sessions.js';

// One message for "no such user" and "wrong password", so the sign-in form
// can't be used to find out which usernames exist.
const SIGN_IN_FAILED = 'Incorrect username or password';
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.';

// Compared against when the username doesn't exist, so a failed sign-in takes
// as long either way.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name ?? u.displayName,
  createdAt: u.created_at ?? u.createdAt,
});

export function authRoutes(db, sessions, { secure, now, limits = {} }) {
  const r = Router();
  const byName = db.prepare('SELECT * FROM users WHERE username = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const insert = db.prepare(
    'INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
  );
  const setName = db.prepare('UPDATE users SET display_name = ? WHERE id = ?');
  const setHash = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const removeUser = db.prepare('DELETE FROM users WHERE id = ?');

  const signInFailures = failureLimiter({ max: 10, windowMs: 15 * 60_000, now });
  const ipFailures = failureLimiter({ max: 50, windowMs: 15 * 60_000, now });
  const signUps = failureLimiter({ max: limits.signUpsPerHour ?? 10, windowMs: 60 * 60_000, now });

  const startSession = (req, res, userId) => {
    const { token, expiresAt } = sessions.create(userId, req.get('User-Agent'));
    res.cookie(COOKIE_NAME, token, cookieOptions(secure, expiresAt));
  };
  const endCookie = (res) => res.clearCookie(COOKIE_NAME, cookieOptions(secure));

  const checkPassword = async (userRow, given) =>
    bcrypt.compare(typeof given === 'string' ? given : '', userRow?.password_hash ?? DUMMY_HASH)
      .then((ok) => ok && Boolean(userRow));

  r.get('/me', (req, res) => {
    res.json({ user: req.user ? publicUser(req.user) : null });
  });

  r.post('/register', async (req, res) => {
    if (signUps.blocked(req.ip)) throw new HttpError(429, TOO_MANY);
    const name = username(req.body?.username);
    const pass = password(req.body?.password);
    const shown = displayName(req.body?.displayName, name);
    if (byName.get(name)) throw new HttpError(409, 'That username is taken');

    const hash = await bcrypt.hash(pass, 10);
    let info;
    try {
      info = insert.run(name, shown, hash);
    } catch (err) {
      // Two sign-ups for the same name at once: the UNIQUE index catches the second.
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'That username is taken');
      throw err;
    }
    signUps.record(req.ip);
    startSession(req, res, info.lastInsertRowid);
    res.status(201).json({ user: publicUser(byId.get(info.lastInsertRowid)) });
  });

  r.post('/login', async (req, res) => {
    const name = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const key = `${req.ip}|${name.toLowerCase()}`;
    if (signInFailures.blocked(key) || ipFailures.blocked(req.ip)) {
      throw new HttpError(429, TOO_MANY);
    }
    const user = name ? byName.get(name) : undefined;
    if (!(await checkPassword(user, req.body?.password))) {
      signInFailures.record(key);
      ipFailures.record(req.ip);
      throw new HttpError(401, SIGN_IN_FAILED);
    }
    signInFailures.clear(key);
    startSession(req, res, user.id);
    res.json({ user: publicUser(user) });
  });

  r.post('/logout', (req, res) => {
    if (req.user) {
      if (req.body?.everywhere) sessions.endAll(req.user.id);
      else sessions.end(req.sessionTokenHash);
    }
    endCookie(res);
    res.status(204).end();
  });

  r.patch('/me', requireUser, (req, res) => {
    const shown = displayName(req.body?.displayName, req.user.username);
    setName.run(shown, req.user.id);
    res.json({ user: publicUser(byId.get(req.user.id)) });
  });

  // Changing the password signs out every other browser.
  r.post('/password', requireUser, async (req, res) => {
    const user = byId.get(req.user.id);
    if (!(await checkPassword(user, req.body?.currentPassword))) {
      throw new HttpError(400, 'Your current password is not correct');
    }
    const next = password(req.body?.newPassword, 'New password');
    setHash.run(await bcrypt.hash(next, 10), user.id);
    sessions.endOthers(user.id, req.sessionTokenHash);
    res.json({ user: publicUser(user) });
  });

  // Deletes the account and everything saved under it.
  r.delete('/me', requireUser, async (req, res) => {
    const user = byId.get(req.user.id);
    if (!(await checkPassword(user, req.body?.password))) {
      throw new HttpError(400, 'Your password is not correct');
    }
    removeUser.run(user.id);
    endCookie(res);
    res.status(204).end();
  });

  return r;
}
