import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  authorReport, chapterMaterial, estimateCost, mergeChapter, missingTaskPaths, otherChapterProblems, readQuizFile,
  researchPrompt, saveChapter, toChapterQuiz, writePrompt, type Draft,
} from '../lib/author.ts';
import { QuizError } from '../lib/quiz.ts';
import { sampleCurriculum, sampleQuiz } from './fixtures.ts';

const curriculum = sampleCurriculum();
const [one] = curriculum.chapters;
const tempDirs: string[] = [];
after(() => Promise.all(tempDirs.map(dir => rm(dir, { recursive: true, force: true }))));

const draft: Draft = {
  draw: { choice: 1, free: 1 },
  questions: [
    { id: 'c1', type: 'Choice', prompt: 'P?', options: ['a', 'b'], answer: 0, explanation: 'E', covers: ['one/solo/watch'],
      rubric: [], modelAnswer: '', source: 'https://example.com/v', indirect: true },
    { id: 'f1', type: 'free', prompt: 'Explain.', options: [], answer: 0, explanation: '', covers: [],
      rubric: [{ point: 'R', covers: ['one/pair/b'] }], modelAnswer: 'M', source: 'one/pair/b', indirect: false },
  ],
  sources: [{ url: 'https://example.com/v', status: 'indirect', note: 'video; used the transcript' }],
};

test('the chapter material lists required tasks with paths, links and notes, and leaves out optional sections', () => {
  const text = chapterMaterial(one);
  assert.match(text, /Task path: one\/pair\/b/);
  assert.match(text, /- Video: https:\/\/example\.com\/v/);
  assert.match(text, /Read: All of it/);
  assert.match(text, /Check yourself: Why\?/);
  assert.doesNotMatch(text, /one\/extra\/x/);
});

test('the research prompt puts every link in the user message, where web fetch is allowed to follow it', () => {
  assert.match(researchPrompt(one).user, /https:\/\/example\.com\/v/);
});

test('the research prompt asks for the notes in one final message, where they arrive as text', () => {
  assert.match(researchPrompt(one).system, /after your last tool call/);
});

test('missingTaskPaths lists the required tasks the notes never mention', () => {
  assert.deepEqual(missingTaskPaths(one, '## one/solo/watch\nnotes\n## one/pair/a\nnotes'), ['one/pair/b']);
  // A longer path that merely starts with a task's path doesn't count for it.
  assert.deepEqual(missingTaskPaths(one, 'one/solo/watch one/pair/a one/pair/bx'), ['one/pair/b']);
  assert.deepEqual(missingTaskPaths(one, 'one/solo/watch, one/pair/a and one/pair/b.'), []);
});

test('otherChapterProblems checks the rest of the file and ignores the chapter about to be written', () => {
  const file = sampleQuiz();
  file.chapters.one.draw.choice = 9;
  assert.deepEqual(otherChapterProblems(file, 'one', curriculum), []);
  assert.match(otherChapterProblems(file, 'two', curriculum).join('\n'), /chapters\.one: draw\.choice is 9/);
  assert.deepEqual(otherChapterProblems({ version: 1, chapters: { nope: {} } }, 'one', curriculum), ['chapters.nope: no chapter has this id']);
  assert.deepEqual(otherChapterProblems([], 'one', curriculum), ['the file must contain a JSON object']);
});

test('readQuizFile names the file when its JSON is corrupt, and gives null when there is none', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'author-'));
  tempDirs.push(dir);
  const path = join(dir, 'sample.quiz.json');
  assert.equal(await readQuizFile(path), null);
  await writeFile(path, '{ "version": 1,');
  await assert.rejects(readQuizFile(path), (err: Error) => err.message.includes(path) && /invalid JSON/.test(err.message));
});

test('the write prompt carries the notes as data', () => {
  assert.match(writePrompt(one, 'NOTES').user, /<research_notes>\nNOTES\n<\/research_notes>/);
});

test('toChapterQuiz keeps only the fields of each type', () => {
  assert.deepEqual(toChapterQuiz(draft), {
    draw: { choice: 1, free: 1 },
    questions: [
      { id: 'c1', type: 'choice', prompt: 'P?', options: ['a', 'b'], answer: 0, explanation: 'E', covers: ['one/solo/watch'] },
      { id: 'f1', type: 'free', prompt: 'Explain.', rubric: [{ point: 'R', covers: ['one/pair/b'] }], modelAnswer: 'M' },
    ],
  });
});

test('mergeChapter adds a chapter, and replaces one only when asked', () => {
  const quiz = sampleQuiz().chapters.one;
  assert.deepEqual(mergeChapter(null, 'one', quiz, false), { version: 1, chapters: { one: quiz } });
  assert.throws(() => mergeChapter(sampleQuiz(), 'one', quiz, false), /--replace/);
  assert.equal(mergeChapter(sampleQuiz(), 'one', { ...quiz, draw: { choice: 1, free: 0 } }, true).chapters.one.draw.choice, 1);
});

test('saveChapter writes a valid pool and refuses an invalid one without touching the file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'author-'));
  tempDirs.push(dir);
  const path = join(dir, 'sample.quiz.json');
  await saveChapter(path, curriculum, 'one', sampleQuiz().chapters.one, false);
  const written = await readFile(path, 'utf8');
  assert.deepEqual(JSON.parse(written), sampleQuiz());
  const broken = { ...sampleQuiz().chapters.one, draw: { choice: 9, free: 1 } };
  await assert.rejects(saveChapter(path, curriculum, 'one', broken, true), QuizError);
  assert.equal(await readFile(path, 'utf8'), written);
});

test('estimateCost prices tokens and searches', () => {
  const cost = estimateCost([{ input_tokens: 1_000_000, output_tokens: 100_000, server_tool_use: { web_search_requests: 10, web_fetch_requests: 3 } }]);
  assert.equal(cost.searches, 10);
  assert.equal(cost.fetches, 3);
  assert.ok(Math.abs(cost.dollars - 6.1) < 1e-9, String(cost.dollars));
});

test('estimateCost prices cache writes and cache reads apart from plain input', () => {
  const cost = estimateCost([{ input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 }]);
  assert.equal(cost.tokensIn, 1_000_000);
  assert.equal(cost.cacheWrite, 1_000_000);
  assert.equal(cost.cacheRead, 1_000_000);
  assert.ok(Math.abs(cost.dollars - 9.2) < 1e-9, String(cost.dollars));
});

test('the report ends with a usage line that shows cache writes and reads', () => {
  const report = authorReport(draft, one, [{ input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 2000, cache_read_input_tokens: 3000 }]);
  assert.match(report, /\nUsage: 100 input tokens, 2000 written to the cache, 3000 read from the cache, 50 output tokens/);
  assert.doesNotMatch(authorReport(draft, one, []), /Usage:/);
});

test('the report counts questions per section and flags what to check closely', () => {
  const report = authorReport(draft, one, []);
  assert.match(report, /Solo: 1/);
  assert.match(report, /Pair: 1/);
  assert.match(report, /c1: https:\/\/example\.com\/v/);
  assert.match(report, /video; used the transcript/);
});
