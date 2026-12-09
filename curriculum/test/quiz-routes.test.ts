import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../lib/app.ts';
import type { Grader } from '../lib/grader.ts';
import { openProgressStore } from '../lib/progress-store.ts';
import { allTaskPaths } from '../public/model.js';
import { sampleCurriculum, sampleQuiz } from './fixtures.ts';

const servers: Server[] = [];
const tempDirs: string[] = [];
after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  await Promise.all(tempDirs.map(dir => rm(dir, { recursive: true, force: true })));
});

const now = () => new Date('2026-12-09T10:00:00.000Z');

async function start(grade: Grader | null) {
  const dir = await mkdtemp(join(tmpdir(), 'quiz-routes-'));
  tempDirs.push(dir);
  const publicDir = join(dir, 'public');
  await mkdir(publicDir);
  const curriculum = sampleCurriculum();
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(curriculum));
  const store = await openProgressStore(file, new Set(allTaskPaths(curriculum)), now);
  const server = createApp({ curriculum, store, publicDir, quizzes: sampleQuiz(), grade, now, log: () => {} });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const submit = (body: unknown, chapter = 'one') => fetch(`${base}/api/quizzes/${chapter}/attempts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { base, store, submit };
}

// Meets the first rubric point only, and fails outright on demand.
const fakeGrade: Grader = async (question, answer) => {
  if (answer.includes('BREAK')) throw new Error('grader down');
  return { met: question.rubric.map((_, i) => i === 0), feedback: question.rubric.map((_, i) => `feedback ${i}`) };
};
// c1 is answered right, c2 wrong.
const answers = { questions: ['c1', 'c2', 'f1'], choices: { c1: 0, c2: 0 }, free: { f1: 'An answer' } };

test('GET /api/quizzes gives the grading mode and the quizzes', async () => {
  const claude = await start(fakeGrade);
  assert.deepEqual(await (await fetch(`${claude.base}/api/quizzes`)).json(), { grading: 'claude', chapters: sampleQuiz().chapters });
  const self = await start(null);
  assert.equal((await (await fetch(`${self.base}/api/quizzes`)).json()).grading, 'self');
});

test('an attempt is graded, scored, saved and returned', async () => {
  const { store, submit } = await start(fakeGrade);
  const res = await submit(answers);
  assert.equal(res.status, 201);
  const expected = {
    at: '2026-12-09T10:00:00.000Z', score: 0.5, passed: false, graded: 'claude',
    questions: ['c1', 'c2', 'f1'], missed: { c2: true, f1: [1] },
    feedback: { f1: ['feedback 0', 'feedback 1'] }, answers: { f1: 'An answer' },
  };
  const body = await res.json();
  assert.deepEqual(body.attempt, expected);
  assert.deepEqual(body.progress.quizzes.one.attempts, [expected]);
  assert.deepEqual(store.read().quizzes.one?.attempts, [expected]);
});

test('in self mode the rubric marks come from the request', async () => {
  const { submit } = await start(null);
  const res = await submit({ ...answers, choices: { c1: 0, c2: 1 }, self: { f1: [true, true] } });
  assert.equal(res.status, 201);
  const { attempt } = await res.json();
  assert.deepEqual([attempt.score, attempt.passed, attempt.graded, attempt.feedback], [1, true, 'self', {}]);
});

test('self mode needs a mark for every rubric point', async () => {
  const { submit } = await start(null);
  assert.equal((await submit({ ...answers, self: { f1: [true] } })).status, 400);
  assert.equal((await submit(answers)).status, 400);
});

test('a grader failure is a 502 and nothing is saved', async () => {
  const { store, submit } = await start(fakeGrade);
  const res = await submit({ ...answers, free: { f1: 'BREAK' } });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /nothing was saved/);
  assert.deepEqual(store.read().quizzes, {});
});

test('malformed attempts are a 400', async () => {
  const { submit } = await start(fakeGrade);
  const bad = [
    {},
    { ...answers, questions: [] },
    { ...answers, questions: ['c1', 'c1'] },
    { ...answers, questions: ['nope'] },
    { ...answers, choices: { c1: 5, c2: 0 } },
    { ...answers, choices: { c1: 0 } },
    { ...answers, free: { f1: '   ' } },
    { ...answers, free: {} },
    '{ not json',
  ];
  for (const body of bad) assert.equal((await submit(body)).status, 400, JSON.stringify(body));
});

test('an attempt may be longer than a task update, up to its own limit', async () => {
  const { submit } = await start(fakeGrade);
  assert.equal((await submit({ ...answers, free: { f1: 'x'.repeat(20_000) } })).status, 201);
  assert.equal((await submit({ ...answers, free: { f1: 'x'.repeat(70_000) } })).status, 413);
});

test('an attempt for a chapter without a quiz is a 404', async () => {
  const { submit } = await start(fakeGrade);
  assert.equal((await submit(answers, 'two')).status, 404);
});

test('a chapter id that names an Object.prototype property is a 404, not a crash', async () => {
  const { submit } = await start(fakeGrade);
  assert.equal((await submit(answers, 'constructor')).status, 404);
});

test('an attempt that is not JSON is a 415', async () => {
  const { base } = await start(fakeGrade);
  const res = await fetch(`${base}/api/quizzes/one/attempts`, { method: 'POST', body: 'questions=c1' });
  assert.equal(res.status, 415);
});
