import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

// Starts the API on a random port with a fresh in-memory database.
// `clock.now` can be moved forward to expire sessions.
export async function startServer(options = {}) {
  const clock = { now: Date.parse('2026-06-01T12:00:00Z') };
  const db = openDb(':memory:');
  const app = createApp({ db, now: () => clock.now, limits: { signUpsPerHour: 1000 }, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  // A browser-like client that keeps its own cookie.
  function client() {
    let cookie = null;
    const call = async (method, path, body, headers = {}) => {
      const res = await fetch(`${origin}/api${path}`, {
        method,
        headers: {
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...(cookie && { Cookie: cookie }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        const [pair] = setCookie.split(';');
        cookie = pair.endsWith('=') ? null : pair;
      }
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null, setCookie };
    };
    return {
      get cookie() {
        return cookie;
      },
      set cookie(c) {
        cookie = c;
      },
      call,
      get: (p, h) => call('GET', p, undefined, h),
      post: (p, b = {}, h) => call('POST', p, b, h),
      put: (p, b, h) => call('PUT', p, b, h),
      patch: (p, b, h) => call('PATCH', p, b, h),
      del: (p, b = {}, h) => call('DELETE', p, b, h),
    };
  }

  async function signUp(username = 'alice', password = 'password123', displayName) {
    const c = client();
    const res = await c.post('/auth/register', { username, password, displayName });
    if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    c.user = res.body.user;
    return c;
  }

  return { db, clock, origin, client, signUp, close: () => server.close() };
}
