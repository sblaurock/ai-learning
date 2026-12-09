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
 * @typedef {{ version: 1, tasks: Record<string, TaskProgress>, quizzes: Record<string, unknown> }} Progress
 * @typedef {{ sectionsDone: number, sectionsTotal: number, tasksDone: number, tasksTotal: number, minutes: number, done: boolean }} ChapterStats
 */

/**
 * Progress is keyed by this path, so the IDs in it must never change once
 * published: titles can, IDs can't.
 * @param {Chapter} chapter @param {Section} section @param {Task} task
 */
export function taskPath(chapter, section, task) {
  return `${chapter.id}/${section.id}/${task.id}`;
}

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

/** @param {Progress} progress @param {Chapter} chapter @returns {ChapterStats} */
export function chapterStats(progress, chapter) {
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
  return { sectionsDone, sectionsTotal: sections.length, tasksDone, tasksTotal, minutes, done: sectionsDone === sections.length };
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
