import { test } from 'node:test';
import assert from 'node:assert/strict';
import { own } from '../public/model.js';
import { answeredCount } from '../public/quiz-view.js';
import { sampleQuiz } from './fixtures.ts';

test('own reads only a record’s own keys, never inherited ones', () => {
  assert.equal(own({}, 'constructor'), undefined);
  assert.equal(own({}, 'toString'), undefined);
  assert.equal(own({ constructor: 3 }, 'constructor'), 3);
});

test('questions named after inherited properties count as unanswered until answered', () => {
  const quiz = sampleQuiz().chapters.one;
  quiz.questions[0].id = 'constructor';
  quiz.questions[4].id = 'toString';
  const session = {
    chapterId: 'one', questions: ['constructor', 'toString'], order: {}, choices: {} as Record<string, number>,
    free: {} as Record<string, string>, self: { toString: [false, false] }, phase: 'answering' as const,
    saving: false, attempt: null, error: '',
  };
  assert.equal(answeredCount(session, quiz), 0);
  session.choices['constructor'] = 0;
  session.free['toString'] = 'An answer';
  assert.equal(answeredCount(session, quiz), 2);
});
