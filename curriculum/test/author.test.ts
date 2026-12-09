import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  authorReport, chapterMaterial, estimateCost, mergeChapter, researchPrompt, saveChapter, toChapterQuiz, writePrompt,
  type Draft,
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

test('the report counts questions per section and flags what to check closely', () => {
  const report = authorReport(draft, one, []);
  assert.match(report, /Solo: 1/);
  assert.match(report, /Pair: 1/);
  assert.match(report, /c1: https:\/\/example\.com\/v/);
  assert.match(report, /video; used the transcript/);
});
