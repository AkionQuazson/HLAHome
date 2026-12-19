import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { SESSION_TTL_MS } from '../src/sessions.js';

let s;
before(async () => {
  s = await startServer();
});
after(() => s.close());

describe('accounts', () => {
  test('register signs you in with an HttpOnly, site-wide cookie', async () => {
    const res = await s.client().post('/auth/register', {
      username: 'reg_user',
      password: 'password123',
      displayName: '  Reg   User ',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.username, 'reg_user');
    assert.equal(res.body.user.displayName, 'Reg User');
    assert.equal(res.body.user.password_hash, undefined);
    assert.match(res.setCookie, /^hla_session=/);
    assert.match(res.setCookie, /HttpOnly/i);
    assert.match(res.setCookie, /Path=\//);
    assert.match(res.setCookie, /SameSite=Lax/i);
  });

  test('display name defaults to the username', async () => {
    const c = await s.signUp('plainname');
    assert.equal(c.user.displayName, 'plainname');
  });

  test('me is null when signed out and the user when signed in', async () => {
    assert.deepEqual((await s.client().get('/auth/me')).body, { user: null });
    const c = await s.signUp('me_user');
    const me = await c.get('/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, 'me_user');
  });

  test('usernames are unique regardless of case', async () => {
    await s.signUp('CaseUser');
    const res = await s.client().post('/auth/register', { username: 'caseuser', password: 'password123' });
    assert.equal(res.status, 409);
  });

  test('bad usernames and short passwords are refused', async () => {
    const c = s.client();
    assert.equal((await c.post('/auth/register', { username: 'a', password: 'password123' })).status, 400);
    assert.equal((await c.post('/auth/register', { username: 'has space', password: 'password123' })).status, 400);
    assert.equal((await c.post('/auth/register', { username: 'okname', password: 'short' })).status, 400);
  });

  test('wrong password and unknown user get the same message', async () => {
    await s.signUp('known', 'password123');
    const c = s.client();
    const wrong = await c.post('/auth/login', { username: 'known', password: 'nope-nope' });
    const unknown = await c.post('/auth/login', { username: 'nobody-here', password: 'nope-nope' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error, unknown.body.error);
  });

  test('login works with any capitalization of the username', async () => {
    await s.signUp('MixedCase', 'password123');
    const res = await s.client().post('/auth/login', { username: 'mixedcase', password: 'password123' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.username, 'MixedCase');
  });

  test('logout ends only that browser; everywhere ends all', async () => {
    await s.signUp('multi', 'password123');
    const a = s.client();
    const b = s.client();
    const c = s.client();
    for (const x of [a, b, c]) await x.post('/auth/login', { username: 'multi', password: 'password123' });

    const cookieA = a.cookie;
    assert.equal((await a.post('/auth/logout')).status, 204);
    assert.equal(a.cookie, null);
    a.cookie = cookieA; // the old cookie must not work any more
    assert.equal((await a.get('/auth/me')).body.user, null);
    assert.equal((await b.get('/auth/me')).body.user.username, 'multi');

    await b.post('/auth/logout', { everywhere: true });
    assert.equal((await c.get('/auth/me')).body.user, null);
  });

  test('sessions expire, and are renewed while in use', async () => {
    const c = await s.signUp('expiring');
    s.clock.now += SESSION_TTL_MS * 0.6;
    const renewed = await c.get('/auth/me');
    assert.equal(renewed.body.user.username, 'expiring');
    assert.match(renewed.setCookie ?? '', /hla_session=/, 'cookie renewed past half its life');

    s.clock.now += SESSION_TTL_MS * 0.9;
    assert.equal((await c.get('/auth/me')).body.user.username, 'expiring', 'renewal extended it');

    s.clock.now += SESSION_TTL_MS + 1;
    assert.equal((await c.get('/auth/me')).body.user, null);
  });

  test('display name can be changed', async () => {
    const c = await s.signUp('renamer');
    const res = await c.patch('/auth/me', { displayName: 'Ren' });
    assert.equal(res.body.user.displayName, 'Ren');
    const cleared = await c.patch('/auth/me', { displayName: '' });
    assert.equal(cleared.body.user.displayName, 'renamer');
  });

  test('changing the password signs out other browsers', async () => {
    const a = await s.signUp('pwchange', 'password123');
    const b = s.client();
    await b.post('/auth/login', { username: 'pwchange', password: 'password123' });

    const bad = await a.post('/auth/password', { currentPassword: 'wrong-one', newPassword: 'newpassword1' });
    assert.equal(bad.status, 400);
    const ok = await a.post('/auth/password', { currentPassword: 'password123', newPassword: 'newpassword1' });
    assert.equal(ok.status, 200);

    assert.equal((await a.get('/auth/me')).body.user.username, 'pwchange');
    assert.equal((await b.get('/auth/me')).body.user, null);
    const login = await s.client().post('/auth/login', { username: 'pwchange', password: 'newpassword1' });
    assert.equal(login.status, 200);
  });

  test('deleting an account needs the password and removes its data', async () => {
    const c = await s.signUp('leaver', 'password123');
    await c.put('/data/game/save', { value: { level: 3 } });
    assert.equal((await c.del('/auth/me', { password: 'wrong-one' })).status, 400);
    assert.equal((await c.del('/auth/me', { password: 'password123' })).status, 204);
    const rows = s.db.prepare("SELECT count(*) AS n FROM users WHERE username = 'leaver'").get();
    assert.equal(rows.n, 0);
    const saved = s.db.prepare('SELECT count(*) AS n FROM app_data WHERE user_id = ?').get(c.user.id);
    assert.equal(saved.n, 0);
    const login = await s.client().post('/auth/login', { username: 'leaver', password: 'password123' });
    assert.equal(login.status, 401);
  });

  test('repeated wrong passwords are slowed down', async () => {
    await s.signUp('target', 'password123');
    const c = s.client();
    for (let i = 0; i < 10; i++) {
      assert.equal((await c.post('/auth/login', { username: 'target', password: `wrong-${i}xx` })).status, 401);
    }
    const blocked = await c.post('/auth/login', { username: 'target', password: 'password123' });
    assert.equal(blocked.status, 429);
    s.clock.now += 16 * 60_000;
    assert.equal((await c.post('/auth/login', { username: 'target', password: 'password123' })).status, 200);
  });
});

describe('cross-site protection', () => {
  test('writes from another origin are refused', async () => {
    const c = await s.signUp('csrf_user');
    const res = await c.patch('/auth/me', { displayName: 'Evil' }, { Origin: 'https://evil.example' });
    assert.equal(res.status, 403);
    const same = await c.patch('/auth/me', { displayName: 'Fine' }, { Origin: s.origin });
    assert.equal(same.status, 200);
  });

  test('writes must be JSON', async () => {
    const c = await s.signUp('form_user');
    const res = await fetch(`${s.origin}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: c.cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'everywhere=1',
    });
    assert.equal(res.status, 415);
  });

  test('reads from other origins are not blocked but carry no CORS headers', async () => {
    const res = await fetch(`${s.origin}/api/auth/me`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });
});

describe('app data', () => {
  test('save, read, list and delete values', async () => {
    const c = await s.signUp('saver');
    const saved = await c.put('/data/DoubleDown/settings', { value: { sound: false, players: 3 } });
    assert.equal(saved.status, 200);
    assert.deepEqual((await c.get('/data/DoubleDown/settings')).body.value, { sound: false, players: 3 });

    await c.put('/data/DoubleDown/highscore', { value: 42 });
    const list = await c.get('/data/DoubleDown');
    assert.deepEqual(list.body.keys.map((k) => k.key), ['highscore', 'settings']);

    await c.put('/data/DoubleDown/highscore', { value: 50 });
    assert.equal((await c.get('/data/DoubleDown/highscore')).body.value, 50);

    assert.equal((await c.del('/data/DoubleDown/highscore')).status, 204);
    assert.equal((await c.get('/data/DoubleDown/highscore')).status, 404);
  });

  test('each user sees only their own data', async () => {
    const a = await s.signUp('owner_a');
    const b = await s.signUp('owner_b');
    await a.put('/data/game/save', { value: 'a-save' });
    assert.equal((await b.get('/data/game/save')).status, 404);
    assert.deepEqual((await b.get('/data/game')).body.keys, []);
  });

  test('needs a signed-in user', async () => {
    assert.equal((await s.client().get('/data/game')).status, 401);
  });

  test('values over 64 KB and odd names are refused', async () => {
    const c = await s.signUp('big_saver');
    const big = await c.put('/data/game/big', { value: 'x'.repeat(70 * 1024) });
    assert.equal(big.status, 413);
    assert.equal((await c.put('/data/bad%20app/key', { value: 1 })).status, 400);
    assert.equal((await c.put('/data/game/key', { notValue: 1 })).status, 400);
  });
});

test('unknown API paths are a JSON 404', async () => {
  const res = await s.client().get('/nope');
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'No such endpoint');
});
