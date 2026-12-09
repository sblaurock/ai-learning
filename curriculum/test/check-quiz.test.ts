import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sampleCurriculum, sampleQuiz } from './fixtures.ts';

const run = promisify(execFile);
const script = join(import.meta.dirname, '../scripts/check-quiz.ts');
const dirs: string[] = [];
after(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))));

async function check(quiz: unknown, args: (file: string) => string[] = file => [file]) {
  const dir = await mkdtemp(join(tmpdir(), 'check-quiz-'));
  dirs.push(dir);
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(sampleCurriculum()));
  if (quiz !== undefined) await writeFile(join(dir, 'sample.quiz.json'), JSON.stringify(quiz));
  return run(process.execPath, [script, ...args(file)]).then(
    r => ({ code: 0, out: r.stdout, err: r.stderr }),
    (e: { code: number, stdout: string, stderr: string }) => ({ code: e.code, out: e.stdout, err: e.stderr }),
  );
}

test('a valid quiz file prints a summary per chapter and exits 0', async () => {
  const r = await check(sampleQuiz());
  assert.equal(r.code, 0);
  assert.match(r.out, /^one: 5 questions \(4 choice, 1 written\), draws 2 \+ 1$/m);
});

test('a missing quiz file is not an error', async () => {
  const r = await check(undefined);
  assert.equal(r.code, 0);
  assert.match(r.out, /No quiz file/);
});

test('a broken quiz file prints each problem and exits 1', async () => {
  const quiz = sampleQuiz();
  quiz.chapters.one.questions[0].id = 'Not A Slug';
  quiz.chapters.one.draw.choice = 99;
  const r = await check(quiz);
  assert.equal(r.code, 1);
  assert.match(r.err, /id must be a lowercase slug/);
  assert.match(r.err, /draw\.choice is 99/);
});

test('the last positional argument is the curriculum', async () => {
  const r = await check(sampleQuiz(), file => ['ignored.json', file]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^one: /m);
});

test('no argument prints the usage line and exits 1', async () => {
  const r = await check(sampleQuiz(), () => []);
  assert.equal(r.code, 1);
  assert.match(r.err, /^Usage: /m);
  assert.doesNotMatch(r.err, /^\s+at /m);
});

test('an unknown flag prints the usage line, not a stack trace', async () => {
  const r = await check(sampleQuiz(), file => ['--nope', file]);
  assert.equal(r.code, 1);
  assert.match(r.err, /^Usage: /m);
  assert.doesNotMatch(r.err, /^\s+at /m);
});

test('a pool whose answers are the longest option warns but still exits 0', async () => {
  const quiz = sampleQuiz();
  for (const q of quiz.chapters.one.questions) {
    if (q.type === 'choice') { q.options[q.answer] = 'the correct option, written much longer than the rest'; }
  }
  const r = await check(quiz);
  assert.equal(r.code, 0);
  assert.match(r.err, /^one: warning: the answer is the longest option in 4 of 4 choice questions$/m);
});
