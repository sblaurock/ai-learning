// @ts-check
// Pure calculations over a curriculum and its progress. The page and the
// tests both import this file, so it must not touch the DOM or Node APIs.

/**
 * @typedef {{ label: string, url: string }} Link
 * @typedef {{ id: string, title: string, minutes: number, links?: Link[], read?: string, skip?: string, check?: string }} Task
 * @typedef {{ id: string, title: string, summary?: string, optional?: boolean, tasks: Task[] }} Section
 * @typedef {{ id: string, title: string, summary?: string, optional?: boolean, sections: Section[] }} Chapter
 * @typedef {{ id: string, title: string, checked?: string, intro?: string, chapters: Chapter[] }} Curriculum
 * @typedef {{ done: boolean, doneAt?: string }} TaskProgress
 * @typedef {{ id: string, type: 'choice', prompt: string, options: string[], answer: number, explanation: string, covers: string[] }} ChoiceQuestion
 * @typedef {{ point: string, covers: string[] }} RubricPoint
 * @typedef {{ id: string, type: 'free', prompt: string, rubric: RubricPoint[], modelAnswer: string }} FreeQuestion
 * @typedef {ChoiceQuestion | FreeQuestion} Question
 * @typedef {{ choice: number, free: number }} Draw
 * @typedef {{ draw: Draw, questions: Question[] }} ChapterQuiz
 * @typedef {{ version: 1, chapters: Record<string, ChapterQuiz> }} QuizFile
 * @typedef {{ at: string, score: number, passed: boolean, questions: string[], missed: Record<string, true | number[]>, answers: Record<string, string> }} Attempt
 * @typedef {{ attempts: Attempt[] }} QuizProgress
 * @typedef {{ version: 1, tasks: Record<string, TaskProgress>, quizzes: Record<string, QuizProgress> }} Progress
 * @typedef {{ sectionsDone: number, sectionsTotal: number, tasksDone: number, tasksTotal: number, minutes: number, hasQuiz: boolean, quizPassed: boolean, stepsDone: number, stepsTotal: number, done: boolean }} ChapterStats
 */

/**
 * Progress is keyed by this path, so the IDs in it must never change once
 * published: titles can, IDs can't.
 * @param {Chapter} chapter @param {Section} section @param {Task} task
 */
export function taskPath(chapter, section, task) {
  return `${chapter.id}/${section.id}/${task.id}`;
}

/**
 * A record's own value for a key, never one it inherits. IDs are slugs, and
 * "constructor" is a valid slug that every plain object already answers to.
 * @template T @param {Record<string, T>} record @param {string} key @returns {T | undefined}
 */
export const own = (record, key) => (Object.hasOwn(record, key) ? record[key] : undefined);

/** @param {Curriculum} curriculum @returns {string[]} */
export function allTaskPaths(curriculum) {
  return curriculum.chapters.flatMap(chapter =>
    chapter.sections.flatMap(section => section.tasks.map(task => taskPath(chapter, section, task))));
}

/** @param {Progress} progress @param {string} path */
export function isTaskDone(progress, path) {
  return progress.tasks[path]?.done === true;
}

/** @param {Progress} progress @param {Chapter} chapter @param {Section} section */
export function isSectionDone(progress, chapter, section) {
  return section.tasks.every(task => isTaskDone(progress, taskPath(chapter, section, task)));
}

/** Only tasks store time, so totals can never disagree with them. @param {Section} section */
export function sectionMinutes(section) {
  return section.tasks.reduce((sum, task) => sum + task.minutes, 0);
}

/** Optional sections are shown but never hold a chapter back. @param {Chapter} chapter */
export function requiredSections(chapter) {
  return chapter.sections.filter(section => !section.optional);
}

/**
 * The quiz counts as one more step, so a chapter whose tasks are all done
 * still shows as unfinished until the quiz is passed.
 * @param {Progress} progress @param {Chapter} chapter @param {ChapterQuiz} [quiz] @returns {ChapterStats}
 */
export function chapterStats(progress, chapter, quiz) {
  const sections = requiredSections(chapter);
  let sectionsDone = 0, tasksDone = 0, tasksTotal = 0, minutes = 0;
  for (const section of sections) {
    if (isSectionDone(progress, chapter, section)) sectionsDone++;
    for (const task of section.tasks) {
      tasksTotal++;
      minutes += task.minutes;
      if (isTaskDone(progress, taskPath(chapter, section, task))) tasksDone++;
    }
  }
  const hasQuiz = quiz !== undefined;
  // Passed once is enough: a later retake is practice, not a new requirement.
  const quizPassed = hasQuiz && (own(progress.quizzes, chapter.id)?.attempts ?? []).some(attempt => attempt.passed);
  return {
    sectionsDone, sectionsTotal: sections.length, tasksDone, tasksTotal, minutes, hasQuiz, quizPassed,
    stepsDone: tasksDone + (quizPassed ? 1 : 0),
    stepsTotal: tasksTotal + (hasQuiz ? 1 : 0),
    done: sectionsDone === sections.length && (!hasQuiz || quizPassed),
  };
}

/** Optional chapters don't count toward the headline total. @param {Progress} progress @param {Curriculum} curriculum */
export function overallStats(progress, curriculum) {
  let tasksDone = 0, tasksTotal = 0;
  for (const chapter of curriculum.chapters) {
    if (chapter.optional) continue;
    const stats = chapterStats(progress, chapter);
    tasksDone += stats.tasksDone;
    tasksTotal += stats.tasksTotal;
  }
  return { tasksDone, tasksTotal };
}

/**
 * The task the page opens by default, so the next step is always in view.
 * @param {Progress} progress @param {Chapter} chapter @returns {string | null}
 */
export function firstUnfinishedTask(progress, chapter) {
  for (const section of requiredSections(chapter)) {
    for (const task of section.tasks) {
      const path = taskPath(chapter, section, task);
      if (!isTaskDone(progress, path)) return path;
    }
  }
  return null;
}

/** @param {number} minutes */
export function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** The share of the marks needed to pass, the same for every chapter so a pass means the same thing everywhere. */
export const PASS_MARK = 0.8;

/** "chapter/section" from a task path. @param {string} path */
const sectionOf = path => path.split('/').slice(0, 2).join('/');

/**
 * Every task a question rests on. A written question's come from its rubric
 * points, since each point can test a different task.
 * @param {Question} question @returns {string[]}
 */
export function questionCovers(question) {
  return question.type === 'choice' ? question.covers : question.rubric.flatMap(point => point.covers);
}

/**
 * Takes questions in the given order until every required section has one,
 * without going over the draw sizes. Null when that order can't manage it.
 * @param {Question[]} questions @param {Chapter} chapter @param {Draw} draw @returns {Question[] | null}
 */
export function coveringPicks(questions, chapter, draw) {
  /** @type {Question[]} */
  const picked = [];
  const counts = { choice: 0, free: 0 };
  const covered = new Set();
  for (const section of requiredSections(chapter)) {
    const key = `${chapter.id}/${section.id}`;
    if (covered.has(key)) continue;
    const question = questions.find(q =>
      !picked.includes(q) && counts[q.type] < draw[q.type] && questionCovers(q).some(path => sectionOf(path) === key));
    if (!question) return null;
    picked.push(question);
    counts[question.type]++;
    for (const path of questionCovers(question)) covered.add(sectionOf(path));
  }
  return picked;
}

/** Fisher–Yates, with the random source passed in so tests can fix it. @template T @param {T[]} items @param {() => number} random @returns {T[]} */
export function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The question IDs for a new attempt. Every required section gets a question,
 * then the rest of the draw is filled. Retakes favour what was missed last
 * time, then what hasn't been seen, so the student meets their gaps and fresh
 * material before repeats.
 * @param {ChapterQuiz} quiz @param {Chapter} chapter @param {Attempt[]} history @param {() => number} random @returns {string[]}
 */
export function drawAttempt(quiz, chapter, history, random) {
  const missed = new Set(Object.keys(history.at(-1)?.missed ?? {}));
  const seen = new Set(history.flatMap(attempt => attempt.questions));
  const rank = (/** @type {Question} */ q) => (missed.has(q.id) ? 0 : seen.has(q.id) ? 2 : 1);
  // sort is stable, so the shuffle decides the order within each rank.
  const preferred = shuffle(quiz.questions, random).sort((a, b) => rank(a) - rank(b));
  // The preferred order can use up a type's slots before reaching a section.
  // The pool's own order is checked at startup to cover every section, so it
  // is the fallback that always works.
  const picked = coveringPicks(preferred, chapter, quiz.draw) ?? coveringPicks(quiz.questions, chapter, quiz.draw) ?? [];
  const counts = { choice: 0, free: 0 };
  for (const q of picked) counts[q.type]++;
  for (const q of preferred) {
    if (picked.includes(q) || counts[q.type] >= quiz.draw[q.type]) continue;
    picked.push(q);
    counts[q.type]++;
  }
  // Written answers take longest, so they come last rather than in the way.
  const choice = shuffle(picked.filter(q => q.type === 'choice'), random);
  return [...choice, ...picked.filter(q => q.type === 'free')].map(q => q.id);
}

/**
 * @param {ChapterQuiz} quiz
 * @param {Record<string, number>} choices the chosen option's index in the pool's own order, not the shuffled display order
 * @returns {Record<string, boolean>}
 */
export function gradeChoices(quiz, choices) {
  /** @type {Record<string, boolean>} */
  const correct = {};
  for (const [id, index] of Object.entries(choices)) {
    const question = quiz.questions.find(q => q.id === id);
    if (question?.type === 'choice') correct[id] = question.answer === index;
  }
  return correct;
}

/**
 * Each question is worth the same: a choice question is right or wrong, and a
 * written one earns the share of its rubric points it met.
 * @param {string[]} questions @param {Record<string, boolean>} choiceCorrect @param {Record<string, boolean[]>} freeMet
 */
export function scoreAttempt(questions, choiceCorrect, freeMet) {
  /** @type {Record<string, true | number[]>} */
  const missed = {};
  let total = 0;
  for (const id of questions) {
    if (Object.hasOwn(choiceCorrect, id)) {
      if (choiceCorrect[id]) total += 1;
      else missed[id] = true;
      continue;
    }
    const met = own(freeMet, id) ?? [];
    if (met.length > 0) total += met.filter(Boolean).length / met.length;
    const misses = met.flatMap((m, i) => (m ? [] : [i]));
    if (misses.length > 0) missed[id] = misses;
  }
  // Rounded so that sums of thirds and sixths that make the pass mark can't
  // land a hair under it.
  const score = questions.length === 0 ? 0 : Math.round((total / questions.length) * 10_000) / 10_000;
  return { score, passed: score >= PASS_MARK, missed };
}

/**
 * The tasks behind everything an attempt missed: the Restudy list.
 * @param {Attempt} attempt @param {ChapterQuiz} quiz @returns {Set<string>}
 */
export function missedTasks(attempt, quiz) {
  /** @type {Set<string>} */
  const paths = new Set();
  for (const [id, miss] of Object.entries(attempt.missed)) {
    // A question retired from the pool since has nothing to point at.
    const question = quiz.questions.find(q => q.id === id);
    if (question?.type === 'choice') question.covers.forEach(path => paths.add(path));
    else if (question?.type === 'free' && Array.isArray(miss)) {
      for (const index of miss) question.rubric[index]?.covers.forEach(path => paths.add(path));
    }
  }
  return paths;
}

/**
 * Tasks to badge for review: what the latest attempt missed. A pass clears
 * them, since a passed chapter has nothing left to fix.
 * @param {Attempt[]} history @param {ChapterQuiz | undefined} quiz @returns {Set<string>}
 */
export function reviewTasks(history, quiz) {
  const latest = history.at(-1);
  return latest && quiz && !latest.passed ? missedTasks(latest, quiz) : new Set();
}
