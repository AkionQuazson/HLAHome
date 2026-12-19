import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

try {
  process.loadEnvFile(path.join(serverDir, '.env'));
} catch {
  // No .env file: use the defaults below.
}

const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT) || 4100;
const host = process.env.HOST || (production ? '127.0.0.1' : 'localhost');
const dbFile = path.resolve(serverDir, process.env.DATABASE_FILE || 'data/hla.db');
const allowedOrigins = (process.env.HLA_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// Serve the static site too unless Apache does it (SERVE_STATIC=false).
const serveStatic = process.env.SERVE_STATIC ? process.env.SERVE_STATIC !== 'false' : !production;

const app = createApp({
  db: openDb(dbFile),
  secureCookies: production,
  allowedOrigins,
  publicDir: serveStatic ? path.resolve(serverDir, '..', 'public') : undefined,
});

app.listen(port, host, () => {
  const site = serveStatic ? ` and the site at http://${host}:${port}/` : '';
  console.log(`Homelight Archive API on http://${host}:${port}/api${site}`);
  console.log(`Database: ${dbFile}`);
});
