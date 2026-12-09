// @ts-check
// The chapter quiz: the card at the foot of a chapter, and the quiz itself.
// Rendering only. app.js holds the state and handles the events.
import { formatDate, h, note, srOnly, statusMark } from './dom.js';
import { drawAttempt, missedTasks, PASS_MARK, shuffle } from './model.js';

/**
 * @typedef {import('./model.js').Chapter} Chapter
 * @typedef {import('./model.js').ChapterQuiz} ChapterQuiz
 * @typedef {import('./model.js').Attempt} Attempt
 * @typedef {import('./model.js').Question} Question
 * @typedef {{
 *   chapterId: string,
 *   questions: string[],
 *   order: Record<string, number[]>,
 *   choices: Record<string, number>,
 *   free: Record<string, string>,
 *   self: Record<string, boolean[]>,
 *   phase: 'answering' | 'self-grading' | 'results',
 *   saving: boolean,
 *   attempt: Attempt | null,
 *   error: string,
 * }} QuizSession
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
  const size = quiz.draw.choice + quiz.draw.free;
  const result = latest
    ? `Last attempt ${formatDate(latest.at)}: ${percent(latest.score)}, ${latest.passed ? 'passed' : 'not passed'}.`
    : `${percent(PASS_MARK)} passes. Retake it as often as you like.`;
  return h('section', { class: passed ? 'section quiz-card done' : 'section quiz-card' },
    h('header', { class: 'section-header' },
      statusMark(passed ? 1 : 0, 1, isNext),
      h('h3', {}, srOnly(passed ? 'Done: ' : isNext ? 'Next: ' : ''), 'Chapter quiz'),
      h('span', { class: 'time' }, `${size} ${size === 1 ? 'question' : 'questions'}`)),
    h('div', { class: 'quiz-card-body' },
      h('p', { class: 'summary' }, result),
      h('a', { class: 'button', href: `#${chapter.id}/quiz`, 'data-new-attempt': '', 'data-focus-key': 'take-quiz' },
        latest ? 'Retake the quiz' : 'Take the quiz')));
}

/** @param {ChapterQuiz} quiz @param {string} id */
const questionById = (quiz, id) => quiz.questions.find(q => q.id === id);

/**
 * A fresh attempt. Answers live only in this object, so a reload starts over.
 * Options are shuffled per attempt so a retake can't be answered by position.
 * `order` is each choice question's display order, as indexes into its
 * options; `choices` holds an index in the pool's own order, which is what the
 * server grades.
 * @param {Chapter} chapter @param {ChapterQuiz} quiz @param {Attempt[]} history @param {() => number} random @returns {QuizSession}
 */
export function newSession(chapter, quiz, history, random) {
  const questions = drawAttempt(quiz, chapter, history, random);
  /** @type {Record<string, number[]>} */
  const order = {};
  /** @type {Record<string, boolean[]>} */
  const self = {};
  for (const id of questions) {
    const q = questionById(quiz, id);
    if (q?.type === 'choice') order[id] = shuffle(q.options.map((_, i) => i), random);
    if (q?.type === 'free') self[id] = q.rubric.map(() => false);
  }
  return { chapterId: chapter.id, questions, order, choices: {}, free: {}, self, phase: 'answering', saving: false, attempt: null, error: '' };
}

/** @param {QuizSession} session @param {ChapterQuiz} quiz */
export function answeredCount(session, quiz) {
  return session.questions.filter(id =>
    questionById(quiz, id)?.type === 'choice' ? id in session.choices : (session.free[id] ?? '').trim() !== '').length;
}

/**
 * The quiz page. While answering, it shows inputs. Once submitted, each
 * question shows the right answer and why, so the quiz teaches as well as
 * checks.
 * @param {Chapter} chapter @param {string} marker @param {ChapterQuiz} quiz @param {QuizSession} session
 * @param {'claude' | 'self'} grading @param {(path: string) => string} taskTitle
 */
export function quizView(chapter, marker, quiz, session, grading, taskTitle) {
  const questions = session.questions.map(id => questionById(quiz, id)).filter(q => q !== undefined);
  return h('main', { class: 'chapter quiz' },
    h('header', { class: 'chapter-header' },
      h('p', { class: 'back' }, h('a', { href: `#${chapter.id}`, 'data-focus-key': 'back' }, `Back to chapter ${marker}`)),
      h('p', { class: 'eyebrow' }, `Chapter ${marker} quiz`),
      h('h2', {}, chapter.title)),
    session.phase === 'results' && session.attempt && resultView(chapter, quiz, session.attempt, taskTitle),
    session.phase === 'self-grading' && h('p', { class: 'lede' }, 'Check each written answer against its points, then save the result.'),
    h('ol', { class: 'questions' }, ...questions.map((q, i) => h('li', { class: 'question' }, questionView(q, i + 1, session)))),
    session.error && h('div', { class: 'banner', role: 'alert' }, h('p', {}, session.error)),
    footer(quiz, session, grading));
}

/** @param {Question} q @param {number} n @param {QuizSession} session */
function questionView(q, n, session) {
  const answering = session.phase === 'answering';
  const promptId = `prompt-${q.id}`;
  const prompt = h('p', { class: 'prompt', id: promptId }, h('span', { class: 'number' }, `${n}. `), q.prompt);

  if (q.type === 'choice') {
    const chosen = session.choices[q.id];
    const order = session.order[q.id] ?? q.options.map((_, i) => i);
    const options = order.map(index => {
      if (answering) {
        return h('label', { class: 'option' },
          h('input', {
            type: 'radio', name: `q-${q.id}`, value: String(index), 'data-choice': q.id,
            checked: chosen === index, disabled: session.saving, 'data-focus-key': `choice:${q.id}:${index}`,
          }),
          h('span', {}, q.options[index]));
      }
      const correct = index === q.answer, picked = index === chosen;
      const mark = correct ? (picked ? 'Your answer · correct' : 'Correct answer') : picked ? 'Your answer' : '';
      return h('div', { class: ['option', correct && 'correct', picked && !correct && 'wrong'].filter(Boolean).join(' ') },
        h('span', {}, q.options[index]),
        mark && h('span', { class: 'option-mark' }, mark));
    });
    return h('fieldset', { 'aria-labelledby': promptId }, prompt, ...options,
      !answering && note(chosen === q.answer ? 'Correct' : 'Not quite', q.explanation, 'explanation'));
  }

  if (answering) {
    return h('div', { class: 'free' },
      h('label', { class: 'prompt', for: `answer-${q.id}` }, h('span', { class: 'number' }, `${n}. `), q.prompt),
      h('textarea', { id: `answer-${q.id}`, rows: '6', 'data-free': q.id, disabled: session.saving, 'data-focus-key': `free:${q.id}` },
        session.free[q.id] ?? ''));
  }
  const missed = session.attempt?.missed[q.id];
  const feedback = session.attempt?.feedback[q.id] ?? [];
  const selfGrading = session.phase === 'self-grading';
  return h('div', { class: 'free' }, prompt,
    h('p', { class: 'eyebrow' }, 'Your answer'),
    h('p', { class: 'answer-text' }, session.free[q.id] ?? ''),
    h('p', { class: 'eyebrow' }, selfGrading ? 'Does your answer make these points?' : 'Points'),
    h('ul', { class: 'rubric' }, ...q.rubric.map((point, i) => selfGrading
      ? h('li', {}, h('label', { class: 'option' },
        h('input', {
          type: 'checkbox', 'data-self': q.id, 'data-point': String(i), checked: session.self[q.id]?.[i] === true,
          disabled: session.saving, 'data-focus-key': `self:${q.id}:${i}`,
        }),
        h('span', {}, point.point)))
      : h('li', {},
        h('span', { class: Array.isArray(missed) && missed.includes(i) ? 'verdict missed' : 'verdict met' },
          Array.isArray(missed) && missed.includes(i) ? 'Missed' : 'Met'),
        h('div', {}, h('p', {}, point.point), feedback[i] && h('p', { class: 'feedback' }, feedback[i]))))),
    note('Model answer', q.modelAnswer));
}

/** @param {ChapterQuiz} quiz @param {QuizSession} session @param {'claude' | 'self'} grading */
function footer(quiz, session, grading) {
  if (session.phase === 'results') {
    return h('div', { class: 'quiz-footer' },
      h('button', { type: 'button', class: 'button', 'data-retake': '', 'data-focus-key': 'retake' }, 'Retake the quiz'));
  }
  if (session.phase === 'self-grading') {
    return h('div', { class: 'quiz-footer' },
      h('button', { type: 'button', class: 'button', 'data-save-self': '', disabled: session.saving, 'data-focus-key': 'save-self' },
        session.saving ? 'Saving…' : session.error ? 'Try again' : 'Save result'));
  }
  const total = session.questions.length, answered = answeredCount(session, quiz);
  return h('div', { class: 'quiz-footer' },
    h('button', { type: 'button', class: 'button', 'data-submit': '', disabled: session.saving || answered < total, 'data-focus-key': 'submit' },
      session.saving ? 'Grading…' : session.error ? 'Try again' : 'Submit'),
    h('p', { class: 'answered', id: 'quiz-answered', 'aria-live': 'polite' }, `${answered} of ${total} answered`),
    h('p', { class: 'hint' }, grading === 'claude'
      ? 'Written answers are graded by Claude, which takes a few seconds.'
      : "Written answers are self-graded: after you submit, you'll check them against a list of points."));
}

/** @param {Chapter} chapter @param {ChapterQuiz} quiz @param {Attempt} attempt @param {(path: string) => string} taskTitle */
function resultView(chapter, quiz, attempt, taskTitle) {
  const restudy = [...missedTasks(attempt, quiz)];
  return h('section', { class: attempt.passed ? 'result' : 'result failed' },
    h('h3', { class: 'score', tabindex: '-1', 'data-focus-key': 'result' },
      `${percent(attempt.score)} · ${attempt.passed ? 'Passed' : 'Not passed'}`),
    h('p', {}, attempt.passed
      ? `Saved ${formatDate(attempt.at)}. This chapter's quiz is done.`
      : `Saved ${formatDate(attempt.at)}. ${percent(PASS_MARK)} passes; the tasks below are marked for review.`),
    restudy.length > 0 && h('div', {},
      h('p', { class: 'eyebrow' }, 'Restudy'),
      h('ul', { class: 'restudy' }, ...restudy.map(path =>
        h('li', {}, h('a', { href: `#${chapter.id}`, 'data-restudy': path }, taskTitle(path)))))));
}
