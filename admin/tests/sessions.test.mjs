import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleAdmin } from '../server/admin-api.mjs';
import { sessionStoreFor, createMemorySessionStore } from '../server/sessions.mjs';

// Production uses Cloudflare D1; Node's SQLite adapter is only a test fixture.
const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));
const sqliteTest = (name, callback) => test(name, { skip: !DatabaseSync }, callback);

const env = { ADMIN_PASSWORD: 'test-only-password', ADMIN_SESSION_SECRET: 'test-only-secret-with-at-least-32-characters' };
const origin = 'https://admin.example';
const request = (action, body, cookie) => new Request(`${origin}/api/admin/${action}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function databaseBinding() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(await readFile(new URL('../migrations/0001_admin_sessions.sql', import.meta.url), 'utf8'));
  const binding = { prepare(sql) {
    return { bind(...values) {
      return { run: async () => sqlite.prepare(sql).run(...values), first: async () => sqlite.prepare(sql).get(...values) || null };
    } };
  } };
  return { sqlite, binding };
}

sqliteTest('D1-backed logout rejects copied cookies on subsequent requests', async () => {
  const { sqlite, binding } = await databaseBinding();
  const configured = { ...env, ADMIN_SESSIONS: binding };
  try {
    const login = await handleAdmin(request('login', { password: env.ADMIN_PASSWORD }), configured, {});
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await handleAdmin(request('session', undefined, cookie), configured, {})).json()).authenticated, true);
    // Without the binding a stored cookie must never become a stateless cookie.
    assert.equal((await (await handleAdmin(request('session', undefined, cookie), env, {})).json()).authenticated, false);
    const logout = await handleAdmin(request('logout', {}, cookie), configured, {});
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await (await handleAdmin(request('session', undefined, cookie), configured, {})).json()).authenticated, false);
    assert.equal(sqlite.prepare('SELECT count(*) AS total FROM admin_sessions').get().total, 0);
  } finally { sqlite.close(); }
});

sqliteTest('configured D1 failures never fall back to stateless authentication or report successful logout', async () => {
  const { sqlite, binding } = await databaseBinding();
  const configured = { ...env, ADMIN_SESSIONS: binding };
  const login = await handleAdmin(request('login', { password: env.ADMIN_PASSWORD }), configured, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  sqlite.close();
  for (const [action, body] of [['session', undefined], ['logout', {}], ['login', { password: env.ADMIN_PASSWORD }]]) {
    const response = await handleAdmin(request(action, body, cookie), configured, {});
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('set-cookie'), null);
  }
});

sqliteTest('expired sessions are rejected and cleaned up in both stores', async () => {
  const { sqlite, binding } = await databaseBinding();
  try {
    for (const store of [sessionStoreFor({ ADMIN_SESSIONS: binding }, false), createMemorySessionStore()]) {
      const expired = Date.now() - 1000, future = Date.now() + 10000;
      await store.create('expired', expired);
      assert.equal(await store.has('expired', expired), false);
      await store.create('active', future);
      assert.equal(await store.has('active', future), true);
      assert.equal(await store.has('active', future + 1), false);
    }
    assert.equal(sqlite.prepare("SELECT count(*) AS total FROM admin_sessions WHERE id = 'expired'").get().total, 0);
  } finally { sqlite.close(); }
});
