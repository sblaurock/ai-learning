// @ts-check
// The chapter quiz: the card at the foot of a chapter, and the quiz itself.
// Rendering only. app.js holds the state and handles the events.
import { formatDate, h, srOnly, statusMark } from './dom.js';
import { PASS_MARK } from './model.js';

/**
 * @typedef {import('./model.js').Chapter} Chapter
 * @typedef {import('./model.js').ChapterQuiz} ChapterQuiz
 * @typedef {import('./model.js').Attempt} Attempt
 */

const percent = (/** @type {number} */ score) => `${Math.round(score * 100)}%`;

/**
 * Sits after the sections. Once the sections are done it becomes the
 * chapter's next step and takes the same mark a next task does.
 * @param {Chapter} chapter @param {ChapterQuiz} quiz @param {Attempt[]} history @param {boolean} isNext
 */
export function quizCard(chapter, quiz, history, isNext) {
  const latest = history.at(-1);
  const passed = history.some(attempt => attempt.passed);
  const result = latest
    ? `Last attempt ${formatDate(latest.at)}: ${percent(latest.score)}, ${latest.passed ? 'passed' : 'not passed'}.`
    : `${percent(PASS_MARK)} passes. Retake it as often as you like.`;
  return h('section', { class: passed ? 'section quiz-card done' : 'section quiz-card' },
    h('header', { class: 'section-header' },
      statusMark(passed ? 1 : 0, 1, isNext),
      h('h3', {}, srOnly(passed ? 'Done: ' : isNext ? 'Next: ' : ''), 'Chapter quiz'),
      h('span', { class: 'time' }, `${quiz.draw.choice + quiz.draw.free} questions`)),
    h('div', { class: 'quiz-card-body' },
      h('p', { class: 'summary' }, result),
      h('a', { class: 'button', href: `#${chapter.id}/quiz`, 'data-new-attempt': '', 'data-focus-key': 'take-quiz' },
        latest ? 'Retake the quiz' : 'Take the quiz')));
}
