import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadQuizFile, QuizError, quizFileFor, quizProblems, quizWarnings, longestAnswerCount } from '../lib/quiz.ts';
import { sampleCurriculum, sampleQuiz } from './fixtures.ts';

const curriculum = sampleCurriculum();
const tempDirs: string[] = [];
after(() => Promise.all(tempDirs.map(dir => rm(dir, { recursive: true, force: true }))));

test('the sample quiz file is valid', () => {
  assert.deepEqual(quizProblems(sampleQuiz(), curriculum), []);
});

// Each rule gets one edit that breaks only that rule.
type Edit = (file: any) => void;
const keep = (...ids: string[]): Edit => file => {
  file.chapters.one.questions = file.chapters.one.questions.filter((q: { id: string }) => ids.includes(q.id));
};
const rules: [string, Edit, RegExp][] = [
  ['version is 1', f => { f.version = 2; }, /version must be 1/],
  ['chapters is an object', f => { f.chapters = []; }, /chapters must be an object/],
  ['chapter ids exist', f => { f.chapters.nope = f.chapters.one; }, /chapters\.nope: no chapter has this id/],
  ['only required chapters have quizzes', f => { f.chapters.later = f.chapters.one; }, /chapters\.later: only required chapters/],
  ['question ids are slugs', f => { f.chapters.one.questions[0].id = 'Not A Slug'; }, /id must be a lowercase slug/],
  ['question ids are unique', f => { f.chapters.one.questions[1].id = 'c1'; }, /duplicate id "c1"/],
  ['type is choice or free', f => { f.chapters.one.questions[0].type = 'essay'; }, /type must be "choice" or "free"/],
  ['prompt is non-empty', f => { f.chapters.one.questions[0].prompt = ' '; }, /prompt must be a non-empty string/],
  ['2 to 6 options', f => { f.chapters.one.questions[0].options = ['only']; }, /options must be 2 to 6 non-empty strings/],
  ['answer is in range', f => { f.chapters.one.questions[0].answer = 2; }, /answer must be the index of one of the options/],
  ['explanation is non-empty', f => { delete f.chapters.one.questions[0].explanation; }, /explanation must be a non-empty string/],
  ['covers is non-empty', f => { f.chapters.one.questions[0].covers = []; }, /covers must be a non-empty array/],
  ['covers names real tasks', f => { f.chapters.one.questions[0].covers = ['one/solo/nope']; }, /covers "one\/solo\/nope"/],
  ['covers skips optional sections', f => { f.chapters.one.questions[0].covers = ['one/extra/x']; }, /covers "one\/extra\/x"/],
  ['modelAnswer is non-empty', f => { delete f.chapters.one.questions[4].modelAnswer; }, /modelAnswer must be a non-empty string/],
  ['1 to 6 rubric points', f => { f.chapters.one.questions[4].rubric = []; }, /rubric must have 1 to 6 points/],
  ['rubric point text', f => { f.chapters.one.questions[4].rubric[0].point = ''; }, /rubric\[0\]: point must be a non-empty string/],
  ['rubric point covers', f => { delete f.chapters.one.questions[4].rubric[0].covers; }, /rubric\[0\]: covers must be a non-empty array/],
  ['draw sizes are whole numbers', f => { f.chapters.one.draw = { choice: 0, free: 1 }; }, /draw must be/],
  ['draw fits the pool', f => { f.chapters.one.draw.free = 2; }, /draw\.free is 2 but there are only 1/],
  ['every required section is covered', f => { keep('c1')(f); f.chapters.one.draw = { choice: 1, free: 0 }; }, /no question covers the required section "pair"/],
  ['a draw can cover every section', f => { keep('c1', 'c3')(f); f.chapters.one.draw = { choice: 1, free: 0 }; }, /draw sizes are too small/],
];
for (const [rule, edit, expected] of rules) {
  test(`quiz rule: ${rule}`, () => {
    const file = sampleQuiz();
    edit(file);
    assert.match(quizProblems(file, curriculum).join('\n'), expected);
  });
}

test('the quiz file sits beside the curriculum', () => {
  assert.equal(quizFileFor('/x/ai.json'), '/x/ai.quiz.json');
});

test('a curriculum without a quiz file has no quizzes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'quiz-'));
  tempDirs.push(dir);
  assert.equal(await loadQuizFile(join(dir, 'sample.json'), curriculum), null);
});

test('an invalid quiz file is refused with every problem listed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'quiz-'));
  tempDirs.push(dir);
  const file = sampleQuiz();
  (file as any).version = 2;
  (file.chapters.one.questions[0] as any).answer = 9;
  await writeFile(join(dir, 'sample.quiz.json'), JSON.stringify(file));
  await assert.rejects(loadQuizFile(join(dir, 'sample.json'), curriculum), (err: unknown) =>
    err instanceof QuizError && err.problems.length === 2);
});

test('a quiz file that is not JSON is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'quiz-'));
  tempDirs.push(dir);
  await writeFile(join(dir, 'sample.quiz.json'), '{ nope');
  await assert.rejects(loadQuizFile(join(dir, 'sample.json'), curriculum), /invalid JSON/);
});

test('longestAnswerCount counts only answers strictly longer than every other option', () => {
  const choice = (options: string[], answer: number) => ({ id: 'q', type: 'choice' as const, prompt: 'P', options, answer, explanation: 'E', covers: ['one/solo/watch'] });
  const quiz = { draw: { choice: 1, free: 0 }, questions: [
    choice(['short', 'a much longer answer'], 1),
    choice(['same', 'size'], 0),
  ] };
  assert.deepEqual(longestAnswerCount(quiz), { longest: 1, total: 2 });
  assert.deepEqual(quizWarnings(quiz), ['the answer is the longest option in 1 of 2 choice questions']);
});

test('a pool whose answers are not mostly the longest gets no warning', () => {
  assert.deepEqual(quizWarnings(sampleQuiz().chapters.one), []);
});

test('an explanation that points at an option by position is flagged, naming the question', () => {
  const choice = (id: string, explanation: string) => ({ id, type: 'choice' as const, prompt: 'P', options: ['aaa', 'bbbb'], answer: 0, explanation, covers: ['one/solo/watch'] });
  const quiz = { draw: { choice: 1, free: 0 }, questions: [
    choice('by-word', 'The last option confuses the two.'),
    choice('by-letter', 'Option B is tempting but wrong.'),
    choice('by-content', 'Pick the option a student would skim past: caching helps.'),
    choice('clean', 'Retries help because the failure is transient.'),
  ] };
  assert.deepEqual(quizWarnings(quiz), ['explanations refer to an option by position, but options are shuffled: by-word, by-letter']);
});

test('a quiz file that is not an object is reported with the quiz file prefix', () => {
  assert.deepEqual(quizProblems([], curriculum), ['quiz file: the file must contain a JSON object']);
});
