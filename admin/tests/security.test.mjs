import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../cloudflare/worker.mjs';
import { adminSecurityHeaders } from '../server/security.mjs';

test('all dashboard entry points and API errors receive security headers', async () => {
  const env = { ASSETS: { fetch: async () => new Response('dashboard', {
    headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=3600' },
  }) } };
  for (const path of ['/', '/index.html', '/admin', '/admin/', '/admin/index.html', '/api/admin/content', '/_capo/manifest.json']) {
    const response = await worker.fetch(new Request(`https://admin.example${path}`), env);
    for (const [name, value] of Object.entries(adminSecurityHeaders)) {
      assert.equal(response.headers.get(name), value, `${path}: ${name}`);
    }
    assert.equal(response.status, path.startsWith('/api/') ? 503 : path.startsWith('/_capo') ? 404 : 200);
  }
});

test('Pages static responses use the same policy on every path', async () => {
  const headers = await readFile(new URL('../cloudflare/_headers', import.meta.url), 'utf8');
  const globalRule = headers.split(/\r?\n(?=\S)/)[0];
  assert.ok(globalRule.startsWith('/*\n') || globalRule.startsWith('/*\r\n'));
  for (const [name, value] of Object.entries(adminSecurityHeaders)) assert.ok(globalRule.includes(`  ${name}: ${value}`), name);
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /sandbox="allow-scripts"/);
});
