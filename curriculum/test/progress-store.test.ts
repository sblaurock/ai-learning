import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProgressStore, progressFiles, UnknownTaskError } from '../lib/progress-store.ts';

const known = new Set(['one/solo/watch', 'one/pair/a']);
const clock = () => new Date('2026-12-08T19:04:00.000Z');

// Every test makes its own directory; they are all removed once the file is done.
const tempDirs: string[] = [];
after(() => Promise.all(tempDirs.map(dir => rm(dir, { recursive: true, force: true }))));

async function setup(files: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'progress-'));
  tempDirs.push(dir);
  for (const [name, value] of Object.entries(files)) await writeFile(join(dir, name), JSON.stringify(value));
  return { dir, curriculum: join(dir, 'sample.json'), real: join(dir, 'sample.progress.json') };
}

const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

test('progress files sit beside the curriculum', () => {
  assert.deepEqual(progressFiles('/x/ai.json'), { real: '/x/ai.progress.json', example: '/x/ai.progress.example.json' });
});

test('the first run copies the example file', async () => {
  const example = { version: 1, tasks: { 'one/pair/a': { done: true } }, quizzes: {} };
  const { curriculum, real } = await setup({ 'sample.progress.example.json': example });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(await readJson(real), example);
  assert.deepEqual(store.read(), example);
});

test('the first run without an example starts empty', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read(), { version: 1, tasks: {}, quizzes: {} });
  assert.deepEqual(await readJson(real), { version: 1, tasks: {}, quizzes: {} });
});

test('an existing progress file is never replaced by the example', async () => {
  const mine = { version: 1, tasks: { 'one/solo/watch': { done: true } }, quizzes: {} };
  const { curriculum } = await setup({
    'sample.progress.example.json': { version: 1, tasks: {}, quizzes: {} },
    'sample.progress.json': mine,
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read(), mine);
});

test('checking a task records the time and saves it', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  const returned = await store.setTask('one/pair/a', true);
  const expected = { done: true, doneAt: '2026-12-08T19:04:00.000Z' };
  assert.deepEqual(returned.tasks['one/pair/a'], expected);
  assert.deepEqual((await readJson(real)).tasks['one/pair/a'], expected);
});

test('unchecking keeps the entry without a timestamp', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.setTask('one/pair/a', true);
  await store.setTask('one/pair/a', false);
  assert.deepEqual((await readJson(real)).tasks['one/pair/a'], { done: false });
});

test('unknown task ids are rejected and nothing changes', async () => {
  const { curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await assert.rejects(store.setTask('gone/x/y', true), UnknownTaskError);
  assert.deepEqual(store.read().tasks, {});
});

test('orphaned entries are reported and kept through saves', async () => {
  const { curriculum, real } = await setup({
    'sample.progress.json': { version: 1, tasks: { 'gone/x/y': { done: true } }, quizzes: {} },
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.orphans, ['gone/x/y']);
  await store.setTask('one/pair/a', true);
  assert.deepEqual((await readJson(real)).tasks['gone/x/y'], { done: true });
});

test('saving leaves no temporary file behind', async () => {
  const { dir, curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.setTask('one/pair/a', true);
  assert.deepEqual((await readdir(dir)).filter(name => name.includes('.tmp-')), []);
});

test('two quick changes both reach the file', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await Promise.all([store.setTask('one/pair/a', true), store.setTask('one/solo/watch', true)]);
  const saved = await readJson(real);
  assert.equal(saved.tasks['one/pair/a'].done, true);
  assert.equal(saved.tasks['one/solo/watch'].done, true);
});

test('a failed save leaves the state as it was', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory permissions');
  const { dir, curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await chmod(dir, 0o555);
  try {
    await assert.rejects(store.setTask('one/pair/a', true));
    assert.deepEqual(store.read().tasks, {});
  } finally {
    await chmod(dir, 0o755);
  }
});

test('a progress file without version 1 is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { tasks: {} } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /expected a progress file with "version": 1/);
});

test('a progress file whose tasks are not an object is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { version: 1, tasks: [] } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /"tasks" must be an object/);
});

test('read() returns a copy, not the live state', async () => {
  const { curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  store.read().tasks['one/pair/a'] = { done: true };
  assert.deepEqual(store.read().tasks, {});
});

const attempt = {
  at: '2026-12-09T10:00:00.000Z', score: 0.9, passed: true,
  questions: ['c1'], missed: {}, answers: {},
};

test('a progress file without quizzes starts with none', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { version: 1, tasks: {} } });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read().quizzes, {});
});

test('a progress file whose quizzes are not an object is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { version: 1, tasks: {}, quizzes: [] } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /"quizzes" must be an object/);
});

test('a quiz entry without a list of attempts is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { version: 1, tasks: {}, quizzes: { one: {} } } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /quizzes\.one must be/);
});

test('a malformed attempt is dropped and reported, and the rest still load', async () => {
  const { curriculum } = await setup({
    'sample.progress.json': { version: 1, tasks: {}, quizzes: { one: { attempts: [attempt, { score: 'high' }] } } },
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read().quizzes.one?.attempts, [attempt]);
  assert.deepEqual(store.dropped, ['quizzes.one.attempts[1]']);
});

test('an attempt that carries fields this version no longer writes still loads', async () => {
  const old = { ...attempt, graded: 'claude', feedback: { f1: ['fine'] } };
  const { curriculum } = await setup({
    'sample.progress.json': { version: 1, tasks: {}, quizzes: { one: { attempts: [old] } } },
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read().quizzes.one?.attempts, [old]);
  assert.deepEqual(store.dropped, []);
});

test('addAttempt appends an attempt and saves it', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.addAttempt('one', attempt);
  const returned = await store.addAttempt('one', { ...attempt, score: 0.5, passed: false });
  assert.equal(returned.quizzes.one?.attempts.length, 2);
  assert.deepEqual((await readJson(real)).quizzes.one.attempts[0], attempt);
});

test('a failed attempt save leaves the state as it was', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory permissions');
  const { dir, curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await chmod(dir, 0o555);
  try {
    await assert.rejects(store.addAttempt('one', attempt));
    assert.deepEqual(store.read().quizzes, {});
  } finally {
    await chmod(dir, 0o755);
  }
});

test('a quiz key that is not a chapter slug is refused', async () => {
  const { curriculum, real } = await setup();
  await writeFile(real, '{"version":1,"tasks":{},"quizzes":{"__proto__":{"attempts":[]}}}');
  await assert.rejects(openProgressStore(curriculum, known, clock), /quizzes key "__proto__" must be a lowercase slug/);
});

test('addAttempt rejects a chapter id that is not a slug and changes nothing', async () => {
  const { curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await assert.rejects(store.addAttempt('__proto__', attempt), /invalid chapter id "__proto__"/);
  assert.deepEqual(store.read().quizzes, {});
});

test('an attempt on a chapter named like an Object.prototype member starts a fresh entry', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.addAttempt('constructor', attempt);
  assert.deepEqual((await readJson(real)).quizzes.constructor, { attempts: [attempt] });
});
