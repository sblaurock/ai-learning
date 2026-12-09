import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allTaskPaths, chapterStats, coveringPicks, drawAttempt, firstUnfinishedTask, formatMinutes, gradeChoices,
  isSectionDone, isTaskDone, missedTasks, overallStats, PASS_MARK, questionCovers, reviewTasks, scoreAttempt,
  sectionMinutes, shuffle, type Attempt, type ChapterQuiz,
} from '../public/model.js';
import { emptyProgress, progressWith, sampleCurriculum, sampleQuiz, seeded } from './fixtures.ts';

const curriculum = sampleCurriculum();
const [one] = curriculum.chapters;

test('allTaskPaths lists every task as chapter/section/task', () => {
  assert.deepEqual(allTaskPaths(curriculum), [
    'one/solo/watch', 'one/pair/a', 'one/pair/b', 'one/extra/x', 'two/only/c', 'later/more/d',
  ]);
});

test('isTaskDone is false for missing and unchecked entries', () => {
  const progress = progressWith('one/pair/a');
  progress.tasks['one/pair/b'] = { done: false };
  assert.equal(isTaskDone(progress, 'one/pair/a'), true);
  assert.equal(isTaskDone(progress, 'one/pair/b'), false);
  assert.equal(isTaskDone(progress, 'one/solo/watch'), false);
});

test('a section is done only when every task in it is', () => {
  const pair = one.sections[1];
  assert.equal(isSectionDone(progressWith('one/pair/a'), one, pair), false);
  assert.equal(isSectionDone(progressWith('one/pair/a', 'one/pair/b'), one, pair), true);
});

test('sectionMinutes sums its tasks', () => {
  assert.equal(sectionMinutes(one.sections[1]), 90);
});

test('chapterStats counts required sections only', () => {
  assert.deepEqual(chapterStats(progressWith('one/solo/watch', 'one/extra/x'), one), {
    sectionsDone: 1, sectionsTotal: 2, tasksDone: 1, tasksTotal: 3, minutes: 120,
    hasQuiz: false, quizPassed: false, stepsDone: 1, stepsTotal: 3, done: false,
  });
});

test('a chapter is done when its required sections are, whatever the optional ones', () => {
  assert.equal(chapterStats(progressWith('one/solo/watch', 'one/pair/a', 'one/pair/b'), one).done, true);
});

test('overallStats counts required chapters only', () => {
  assert.deepEqual(overallStats(progressWith('two/only/c', 'later/more/d'), curriculum), { tasksDone: 1, tasksTotal: 4 });
});

test('firstUnfinishedTask skips finished tasks and optional sections', () => {
  assert.equal(firstUnfinishedTask(emptyProgress(), one), 'one/solo/watch');
  assert.equal(firstUnfinishedTask(progressWith('one/solo/watch', 'one/pair/a'), one), 'one/pair/b');
  assert.equal(firstUnfinishedTask(progressWith('one/solo/watch', 'one/pair/a', 'one/pair/b'), one), null);
});

test('formatMinutes uses minutes under an hour and hours with minutes above', () => {
  assert.equal(formatMinutes(35), '35m');
  assert.equal(formatMinutes(60), '1h');
  assert.equal(formatMinutes(90), '1h 30m');
  assert.equal(formatMinutes(210), '3h 30m');
});

const quiz = sampleQuiz().chapters.one;
const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  at: '2026-12-09T10:00:00.000Z', score: 0, passed: false, graded: 'claude',
  questions: [], missed: {}, feedback: {}, answers: {}, ...over,
});
const byId = (q: ChapterQuiz, id: string) => q.questions.find(question => question.id === id)!;

test("questionCovers gathers a free question's covers from its rubric", () => {
  assert.deepEqual(questionCovers(byId(quiz, 'f1')), ['one/pair/b', 'one/solo/watch']);
  assert.deepEqual(questionCovers(byId(quiz, 'c4')), ['one/solo/watch', 'one/pair/a']);
});

test('shuffle keeps every item', () => {
  assert.deepEqual(shuffle([1, 2, 3, 4], seeded(1)).sort(), [1, 2, 3, 4]);
});

test('drawAttempt fills the draw sizes and covers every required section', () => {
  const choiceOnly: ChapterQuiz = { ...quiz, draw: { choice: 2, free: 0 } };
  for (let seed = 0; seed < 50; seed++) {
    const ids = drawAttempt(choiceOnly, one, [], seeded(seed));
    assert.equal(ids.length, 2);
    const sections = new Set(ids.flatMap(id => questionCovers(byId(choiceOnly, id))).map(path => path.split('/')[1]));
    assert.ok(sections.has('solo') && sections.has('pair'), `seed ${seed} drew ${ids.join(', ')}`);
  }
});

test('drawAttempt puts written questions last', () => {
  const ids = drawAttempt(quiz, one, [], seeded(3));
  assert.equal(ids.length, 3);
  assert.equal(ids[2], 'f1');
});

test('drawAttempt prefers questions missed last time, then ones never seen', () => {
  // c3 was missed; c2 and c4 are unseen; c1 and f1 were seen and answered right.
  const history = [attempt({ questions: ['c3', 'c1', 'f1'], missed: { c3: true } })];
  for (let seed = 0; seed < 20; seed++) {
    assert.deepEqual(new Set(drawAttempt(quiz, one, history, seeded(seed))), new Set(['c3', 'c4', 'f1']));
  }
});

test('drawAttempt ignores history about questions no longer in the pool', () => {
  const ids = drawAttempt(quiz, one, [attempt({ questions: ['gone'], missed: { gone: true } })], seeded(1));
  assert.equal(ids.length, 3);
  assert.ok(ids.every(id => quiz.questions.some(q => q.id === id)));
});

test('coveringPicks is null when the draw is too small to reach every section', () => {
  const questions = quiz.questions.filter(q => q.id === 'c1' || q.id === 'c3');
  assert.equal(coveringPicks(questions, one, { choice: 1, free: 0 }), null);
  assert.deepEqual(coveringPicks(questions, one, { choice: 2, free: 0 })?.map(q => q.id), ['c1', 'c3']);
});

test('gradeChoices marks each chosen option against the pool', () => {
  assert.deepEqual(gradeChoices(quiz, { c1: 0, c2: 0 }), { c1: true, c2: false });
});

test('scoreAttempt averages the questions, giving partial credit for rubric points', () => {
  assert.deepEqual(scoreAttempt(['c1', 'c2', 'f1'], { c1: true, c2: false }, { f1: [true, false] }), {
    score: 0.5, passed: false, missed: { c2: true, f1: [1] },
  });
});

test('scoreAttempt treats a question id that names an Object.prototype property as a written question', () => {
  assert.deepEqual(scoreAttempt(['constructor'], {}, { constructor: [false] }), {
    score: 0, passed: false, missed: { constructor: [0] },
  });
});

test('scoreAttempt passes at the pass mark', () => {
  assert.equal(PASS_MARK, 0.8);
  const result = scoreAttempt(['a', 'b', 'c', 'd', 'e'], { a: true, b: true, c: true, d: true, e: false }, {});
  assert.deepEqual(result, { score: 0.8, passed: true, missed: { e: true } });
});

test('missedTasks lists the tasks behind missed questions and missed rubric points', () => {
  assert.deepEqual(missedTasks(attempt({ missed: { c2: true, f1: [0], gone: true } }), quiz), new Set(['one/pair/a', 'one/pair/b']));
});

test('reviewTasks comes from the latest attempt, and a pass clears it', () => {
  const failed = attempt({ missed: { c1: true } });
  assert.deepEqual(reviewTasks([failed], quiz), new Set(['one/solo/watch']));
  assert.deepEqual(reviewTasks([failed, attempt({ passed: true, missed: { c2: true } })], quiz), new Set());
  assert.deepEqual(reviewTasks([], quiz), new Set());
  assert.deepEqual(reviewTasks([failed], undefined), new Set());
});

test('a chapter with a quiz is done only once the quiz has been passed', () => {
  const progress = progressWith('one/solo/watch', 'one/pair/a', 'one/pair/b');
  const before = chapterStats(progress, one, quiz);
  assert.deepEqual([before.done, before.hasQuiz, before.quizPassed, before.stepsDone, before.stepsTotal], [false, true, false, 3, 4]);
  // Passed once counts, even if a later retake fails.
  progress.quizzes.one = { attempts: [attempt({ passed: true }), attempt({ passed: false })] };
  const after = chapterStats(progress, one, quiz);
  assert.deepEqual([after.done, after.quizPassed, after.stepsDone], [true, true, 4]);
});
