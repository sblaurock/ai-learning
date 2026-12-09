import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allTaskPaths, chapterStats, firstUnfinishedTask, formatMinutes,
  isSectionDone, isTaskDone, overallStats, sectionMinutes,
} from '../public/model.js';
import { emptyProgress, progressWith, sampleCurriculum } from './fixtures.ts';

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
    sectionsDone: 1, sectionsTotal: 2, tasksDone: 1, tasksTotal: 3, minutes: 120, done: false,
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
