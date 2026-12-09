import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../lib/app.ts';
import { openProgressStore, type ProgressStore } from '../lib/progress-store.ts';
import { allTaskPaths } from '../public/model.js';
import { sampleCurriculum } from './fixtures.ts';

let server: Server;
let store: ProgressStore;
let port: number;
let base: string;
let tempDir: string;

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'app-'));
  tempDir = dir;
  const publicDir = join(dir, 'public');
  await mkdir(publicDir);
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><title>t</title>');
  await writeFile(join(publicDir, 'app.js'), 'export {};');
  // Outside publicDir: must never be served.
  await writeFile(join(dir, 'secret.txt'), 'secret');
  const curriculum = sampleCurriculum();
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(curriculum));
  store = await openProgressStore(file, new Set(allTaskPaths(curriculum)));
  server = createApp({ curriculum, store, publicDir, log: () => {} });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(tempDir, { recursive: true, force: true });
});

const post = (body: unknown, type = 'application/json') =>
  fetch(`${base}/api/progress/task`, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// fetch() normalises "..", so traversal attempts need a raw request. The same
// goes for Host, which fetch() won't let a caller override.
function rawGet(path: string, host?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: host ? { Host: host } : {} }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject).end();
  });
}

test('GET /api/curriculum returns the curriculum', async () => {
  const res = await fetch(`${base}/api/curriculum`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(await res.json(), sampleCurriculum());
});

test('GET /api/progress returns the current progress', async () => {
  const res = await fetch(`${base}/api/progress`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { version: 1, tasks: {}, quizzes: {} });
});

test('POST /api/progress/task saves one task and returns the progress', async () => {
  const res = await post({ id: 'one/pair/a', done: true });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.tasks['one/pair/a'].done, true);
  assert.equal(store.read().tasks['one/pair/a']?.done, true);
});

test('an unknown task id is a 400', async () => {
  const res = await post({ id: 'gone/x/y', done: true });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /unknown task id/);
});

test('a malformed update is a 400', async () => {
  assert.equal((await post({ id: 'one/pair/a', done: 'yes' })).status, 400);
  assert.equal((await post('{ not json')).status, 400);
});

test('a body over the size cap is a 413, not a dropped connection', async () => {
  const res = await post(JSON.stringify({ id: 'one/pair/a', done: true, padding: 'x'.repeat(20_000) }));
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { error: 'body too large' });
});

test('a request whose Host is not this server is refused', async () => {
  assert.equal((await rawGet('/api/progress', 'evil.example')).status, 421);
  assert.equal((await rawGet('/api/progress', `evil.example:${port}`)).status, 421);
  assert.equal((await rawGet('/api/progress', `localhost:${port}`)).status, 200);
  assert.equal((await rawGet('/api/progress', `127.0.0.1:${port}`)).status, 200);
});

test('a write that is not JSON is a 415', async () => {
  assert.equal((await post('id=one/pair/a&done=true', 'application/x-www-form-urlencoded')).status, 415);
});

test('unknown API routes are a 404', async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/progress`, { method: 'DELETE' })).status, 404);
});

test('static files are served with their type', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const script = await fetch(`${base}/app.js`);
  assert.match(script.headers.get('content-type') ?? '', /^text\/javascript/);
});

test('missing files and unknown types are a 404', async () => {
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/index.php`)).status, 404);
});

test('paths outside the public directory are never served', async () => {
  for (const path of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%2f..%2fetc%2fpasswd', '/a%00.js']) {
    const res = await rawGet(path);
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(res.body, /secret/);
  }
});

test('other methods on static paths are a 405', async () => {
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
});
