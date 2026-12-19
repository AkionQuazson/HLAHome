import { Router } from 'express';
import { HttpError, badRequest, slug } from '../validate.js';
import { requireUser } from '../sessions.js';

// Per-user storage for games and tools that have no server of their own:
// settings, save files, high scores. Each value is any JSON up to 64 KB.
export const MAX_VALUE_BYTES = 64 * 1024;
export const MAX_USER_BYTES = 5 * 1024 * 1024;

export function dataRoutes(db) {
  const r = Router();
  r.use(requireUser);

  const list = db.prepare(`
    SELECT key, updated_at, length(CAST(value AS BLOB)) AS bytes
    FROM app_data WHERE user_id = ? AND app = ? ORDER BY key`);
  const get = db.prepare('SELECT value, updated_at FROM app_data WHERE user_id = ? AND app = ? AND key = ?');
  const used = db.prepare(`
    SELECT coalesce(sum(length(CAST(value AS BLOB))), 0) AS bytes
    FROM app_data WHERE user_id = ? AND NOT (app = ? AND key = ?)`);
  const put = db.prepare(`
    INSERT INTO app_data (user_id, app, key, value) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, app, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`);
  const remove = db.prepare('DELETE FROM app_data WHERE user_id = ? AND app = ? AND key = ?');

  r.get('/:app', (req, res) => {
    const app = slug(req.params.app, 'App name');
    res.json({
      app,
      keys: list.all(req.user.id, app).map((row) => ({
        key: row.key,
        bytes: row.bytes,
        updatedAt: row.updated_at,
      })),
    });
  });

  r.get('/:app/:key', (req, res) => {
    const app = slug(req.params.app, 'App name');
    const key = slug(req.params.key, 'Key');
    const row = get.get(req.user.id, app, key);
    if (!row) throw new HttpError(404, 'Nothing is saved under that key');
    res.json({ key, value: JSON.parse(row.value), updatedAt: row.updated_at });
  });

  r.put('/:app/:key', (req, res) => {
    const app = slug(req.params.app, 'App name');
    const key = slug(req.params.key, 'Key');
    if (!req.body || !('value' in req.body)) throw badRequest('Send { "value": ... }');
    const text = JSON.stringify(req.body.value);
    const bytes = Buffer.byteLength(text);
    if (bytes > MAX_VALUE_BYTES) throw new HttpError(413, 'That value is larger than 64 KB');
    if (used.get(req.user.id, app, key).bytes + bytes > MAX_USER_BYTES) {
      throw new HttpError(413, 'Your saved data has reached its 5 MB limit');
    }
    put.run(req.user.id, app, key, text);
    const row = get.get(req.user.id, app, key);
    res.json({ key, value: req.body.value, updatedAt: row.updated_at });
  });

  r.delete('/:app/:key', (req, res) => {
    const app = slug(req.params.app, 'App name');
    const key = slug(req.params.key, 'Key');
    remove.run(req.user.id, app, key);
    res.status(204).end();
  });

  return r;
}
