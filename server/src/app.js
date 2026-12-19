import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { HttpError } from './validate.js';
import { attachSession, sameOriginWrites, sessionStore } from './sessions.js';
import { authRoutes } from './routes/auth.js';
import { dataRoutes } from './routes/data.js';

/**
 * @param {object} opts
 * @param {import('better-sqlite3').Database} opts.db
 * @param {boolean} [opts.secureCookies]  mark the session cookie Secure (HTTPS only)
 * @param {string[]} [opts.allowedOrigins] extra origins allowed to send writes
 * @param {string} [opts.publicDir]        static site to serve too (development)
 * @param {() => number} [opts.now]        clock in ms (tests move it)
 * @param {{signUpsPerHour?: number}} [opts.limits] per-IP limits (tests raise them)
 */
export function createApp({
  db,
  secureCookies = false,
  allowedOrigins = [],
  publicDir,
  now = () => Date.now(),
  limits,
}) {
  const app = express();
  app.disable('x-powered-by');
  // Apache forwards from the same machine; trust it for the client IP.
  app.set('trust proxy', 'loopback');

  const sessions = sessionStore(db, { now });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '100kb' }));
  api.use(sameOriginWrites(allowedOrigins));
  api.use(attachSession(sessions, { secure: secureCookies }));
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.use('/auth', authRoutes(db, sessions, { secure: secureCookies, now, limits }));
  api.use('/data', dataRoutes(db));
  api.use((_req, _res, next) => next(new HttpError(404, 'No such endpoint')));
  api.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });
  app.use('/api', api);

  // In development the same server serves the site, so the whole thing runs
  // on one port the way Apache + this API do in production.
  if (publicDir && fs.existsSync(publicDir)) {
    app.use(express.static(publicDir, { extensions: ['html'] }));
    const notFound = path.join(publicDir, '404.html');
    app.use((req, res) => {
      res.status(404);
      if (req.accepts('html') && fs.existsSync(notFound)) return res.sendFile(notFound);
      res.type('text').send('Not found');
    });
  }

  return app;
}
