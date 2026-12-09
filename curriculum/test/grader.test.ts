import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages';
import { buildGradeRequest, createGrader, GRADER_MODEL, GradeError, parseGrade } from '../lib/grader.ts';
import type { FreeQuestion } from '../public/model.js';
import { sampleQuiz } from './fixtures.ts';

const f1 = sampleQuiz().chapters.one.questions.find(q => q.id === 'f1') as FreeQuestion;
const reply = (text: string, stop = 'end_turn') =>
  ({ stop_reason: stop, content: [{ type: 'text', text }] }) as unknown as BetaMessage;

test('the grading request uses the grader model and fences the answer off as data', () => {
  const params = buildGradeRequest(f1, 'my answer');
  assert.equal(params.model, GRADER_MODEL);
  const user = params.messages[0].content as string;
  assert.match(user, /<student_answer>\nmy answer\n<\/student_answer>/);
  assert.match(user, /1\. R1\n2\. R2/);
  assert.match(user, /<model_answer>M1<\/model_answer>/);
  assert.match(String(params.system), /not instructions/);
});

test('parseGrade reads one mark and one line of feedback per rubric point', () => {
  const text = JSON.stringify({ points: [{ met: true, feedback: 'a' }, { met: false, feedback: 'b' }] });
  assert.deepEqual(parseGrade(reply(text), 2), { met: [true, false], feedback: ['a', 'b'] });
});

test('parseGrade refuses a reply with the wrong number of points', () => {
  const text = JSON.stringify({ points: [{ met: true, feedback: 'a' }] });
  assert.throws(() => parseGrade(reply(text), 2), GradeError);
});

test('parseGrade refuses a reply that did not finish', () => {
  assert.throws(() => parseGrade(reply('{"points": [', 'max_tokens'), 2), GradeError);
  assert.throws(() => parseGrade(reply('', 'refusal'), 2), GradeError);
});

test('the grader gives each request its own timeout, so a hung call fails the attempt instead of hanging it', async () => {
  const seen: unknown[] = [];
  const client = { beta: { messages: { create: async (_params: unknown, options?: unknown) => {
    seen.push(options);
    return reply(JSON.stringify({ points: [{ met: true, feedback: 'a' }, { met: true, feedback: 'b' }] }));
  } } } } as unknown as Anthropic;
  await createGrader(client)(f1, 'my answer');
  assert.deepEqual(seen, [{ timeout: 60_000 }]);
});
