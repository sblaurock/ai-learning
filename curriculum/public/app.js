// @ts-check
import {
  chapterStats, firstUnfinishedTask, formatMinutes, isSectionDone,
  isTaskDone, overallStats, sectionMinutes, taskPath,
} from './model.js';

/**
 * @typedef {import('./model.js').Curriculum} Curriculum
 * @typedef {import('./model.js').Chapter} Chapter
 * @typedef {import('./model.js').Section} Section
 * @typedef {import('./model.js').Task} Task
 * @typedef {import('./model.js').Progress} Progress
 */

const app = /** @type {HTMLElement} */ (document.getElementById('app'));

/** @type {{ curriculum: Curriculum, progress: Progress }} */
let data;

// Notes the reader has opened or closed by hand. Tracking "closed" separately
// lets them close the auto-opened next task without it springing back.
const ui = {
  chapterId: '',
  opened: /** @type {Set<string>} */ (new Set()),
  closed: /** @type {Set<string>} */ (new Set()),
  error: '',
};

/**
 * Builds an element. Strings become text nodes, so curriculum text can never
 * be parsed as HTML.
 * @param {string} tag
 * @param {Record<string, string | boolean | undefined>} [attrs]
 * @param {...(Node | string | false | null | undefined)} children
 */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  return el;
}

/** @param {Chapter} chapter */
function chapterLabel(chapter) {
  if (chapter.optional) return chapter.title;
  const number = data.curriculum.chapters.filter(c => !c.optional).indexOf(chapter) + 1;
  return `${number} · ${chapter.title}`;
}

/** @param {number} done @param {number} total @param {string} what */
function progressBar(done, total, what) {
  const percent = total === 0 ? 0 : Math.round((100 * done) / total);
  return h('div', {
    class: 'bar', role: 'progressbar',
    'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(done),
    'aria-label': `${done} of ${total} ${what} done`,
  }, h('div', { class: 'bar-fill', style: `width: ${percent}%` }));
}

const optionalTag = () => h('span', { class: 'tag' }, 'optional');

function currentChapter() {
  return data.curriculum.chapters.find(c => c.id === ui.chapterId) ?? data.curriculum.chapters[0];
}

function chapterFromHash() {
  // Chapter IDs are validated slugs, so they never need decoding, and
  // decoding a malformed hash would throw.
  const id = location.hash.slice(1);
  return data.curriculum.chapters.some(c => c.id === id) ? id : data.curriculum.chapters[0].id;
}

/** @param {string} path @param {string | null} next */
function isOpen(path, next) {
  return ui.opened.has(path) || (path === next && !ui.closed.has(path));
}

function errorBanner() {
  if (!ui.error) return null;
  return h('div', { class: 'banner', role: 'alert' },
    h('p', {}, ui.error),
    h('button', { type: 'button', 'data-dismiss': '' }, 'Dismiss'));
}

function masthead() {
  const { tasksDone, tasksTotal } = overallStats(data.progress, data.curriculum);
  const checked = data.curriculum.checked ? ` · content checked ${data.curriculum.checked}` : '';
  return h('header', { class: 'masthead' },
    h('h1', {}, data.curriculum.title),
    h('p', { class: 'overall' }, `${tasksDone} of ${tasksTotal} tasks${checked}`));
}

/** @param {Chapter} chapter */
function chapterLink(chapter) {
  const stats = chapterStats(data.progress, chapter);
  const current = chapter.id === ui.chapterId;
  return h('li', {},
    h('a', { href: `#${chapter.id}`, 'data-focus-key': `chapter:${chapter.id}`, class: current ? 'chapter-link current' : 'chapter-link', 'aria-current': current ? 'page' : undefined },
      h('span', { class: 'chapter-link-row' },
        h('span', {}, chapterLabel(chapter)),
        h('span', { class: 'count' }, `${stats.sectionsDone}/${stats.sectionsTotal}`)),
      progressBar(stats.tasksDone, stats.tasksTotal, 'tasks')));
}

function sidebar() {
  const required = data.curriculum.chapters.filter(c => !c.optional);
  const optional = data.curriculum.chapters.filter(c => c.optional);
  return h('nav', { class: 'sidebar', 'aria-label': 'Chapters' },
    h('ol', { class: 'chapter-list' }, ...required.map(chapterLink)),
    optional.length > 0 && h('p', { class: 'list-heading' }, 'Optional'),
    optional.length > 0 && h('ul', { class: 'chapter-list' }, ...optional.map(chapterLink)));
}

/** @param {string} label @param {string | undefined} text */
function note(label, text) {
  return text ? h('p', {}, h('span', { class: 'label' }, label), text) : null;
}

/**
 * One task row with its notes. A one-task section uses this too, titled by
 * the section, so it reads as a single checkbox rather than a header over a
 * one-item list.
 * @param {Chapter} chapter @param {Section} section @param {Task} task
 * @param {{ title: string, next: string | null, heading?: boolean, summary?: string, tags?: Node[] }} options
 */
function taskView(chapter, section, task, { title, next, heading = false, summary, tags = [] }) {
  const path = taskPath(chapter, section, task);
  const done = isTaskDone(data.progress, path);
  const hasNotes = Boolean(task.read || task.skip || task.check);
  const open = hasNotes && isOpen(path, next);
  // Collision-free only because the ID slug pattern forbids "--" inside an ID.
  const domId = path.replaceAll('/', '--');
  const label = h('label', { for: `check-${domId}` }, title);

  const classes = ['task', done && 'done', path === next && 'next'].filter(Boolean).join(' ');

  return h('div', { class: classes },
    h('div', { class: 'task-row' },
      h('input', { type: 'checkbox', id: `check-${domId}`, class: 'check', checked: done, 'data-path': path, 'data-focus-key': `check:${path}` }),
      hasNotes
        ? h('button', {
          type: 'button', class: 'toggle', 'data-toggle': path, 'data-focus-key': `toggle:${path}`,
          'aria-expanded': String(open), 'aria-controls': `notes-${domId}`, 'aria-label': open ? 'Hide notes' : 'Show notes',
        }, open ? '▾' : '▸')
        : h('span', { class: 'toggle-spacer' }),
      h(heading ? 'h3' : 'span', { class: 'task-title' }, label),
      ...tags,
      h('span', { class: 'links' }, ...(task.links ?? []).map(link =>
        h('a', { class: 'chip', href: link.url, target: '_blank', rel: 'noopener noreferrer' }, `${link.label} ↗`))),
      h('span', { class: 'time' }, formatMinutes(task.minutes))),
    summary && h('p', { class: 'summary' }, summary),
    open && h('div', { class: 'notes', id: `notes-${domId}` },
      note('Read', task.read),
      note('Skip', task.skip),
      task.check && h('p', { class: 'check-yourself' }, h('span', { class: 'label' }, 'Check yourself'), task.check)));
}

/** @param {Chapter} chapter @param {Section} section @param {string | null} next */
function sectionView(chapter, section, next) {
  const done = isSectionDone(data.progress, chapter, section);
  const className = done ? 'section done' : 'section';

  if (section.tasks.length === 1) {
    return h('section', { class: className },
      taskView(chapter, section, section.tasks[0], {
        title: section.title, heading: true, summary: section.summary, next,
        tags: section.optional ? [optionalTag()] : [],
      }));
  }

  const doneCount = section.tasks.filter(task => isTaskDone(data.progress, taskPath(chapter, section, task))).length;
  return h('section', { class: className },
    h('header', { class: 'section-header' },
      h('span', { class: 'section-status', 'aria-hidden': 'true' }, done ? '✓' : ''),
      h('h3', {}, section.title),
      section.optional && optionalTag(),
      h('span', { class: 'count' }, `${doneCount} of ${section.tasks.length}`),
      h('span', { class: 'time' }, formatMinutes(sectionMinutes(section)))),
    section.summary && h('p', { class: 'summary' }, section.summary),
    h('ul', { class: 'tasks' }, ...section.tasks.map(task =>
      h('li', {}, taskView(chapter, section, task, { title: task.title, next })))));
}

/** @param {Chapter} chapter */
function chapterView(chapter) {
  const stats = chapterStats(data.progress, chapter);
  const next = firstUnfinishedTask(data.progress, chapter);
  const intro = chapter === data.curriculum.chapters[0] && data.curriculum.intro;
  return h('main', { class: 'chapter' },
    intro && h('div', { class: 'intro' }, ...intro.split(/\n{2,}/).map(paragraph => h('p', {}, paragraph))),
    h('header', { class: 'chapter-header' },
      h('h2', {}, chapterLabel(chapter)),
      chapter.optional && optionalTag(),
      h('p', { class: 'chapter-meta' },
        `${stats.sectionsDone} of ${stats.sectionsTotal} sections · ${formatMinutes(stats.minutes)}${stats.done ? ' · complete' : ''}`)),
    chapter.summary && h('p', { class: 'summary' }, chapter.summary),
    progressBar(stats.tasksDone, stats.tasksTotal, 'tasks'),
    ...chapter.sections.map(section => sectionView(chapter, section, next)));
}

function render() {
  // The whole page is rebuilt on each change, so put keyboard focus back on
  // the control that had it.
  const focusKey = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focusKey : undefined;
  app.replaceChildren(
    errorBanner() ?? '',
    masthead(),
    h('div', { class: 'layout' }, sidebar(), chapterView(currentChapter())));
  if (focusKey) {
    /** @type {HTMLElement | null} */ (app.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`))?.focus();
  }
}

/** @param {string} path @param {Progress['tasks'][string] | undefined} previous */
function rollback(path, previous) {
  if (previous === undefined) delete data.progress.tasks[path];
  else data.progress.tasks[path] = previous;
}

/** @param {string} path @param {boolean} done */
async function setTask(path, done) {
  // Optimistic: show the change at once, and undo it if the save fails.
  const previous = data.progress.tasks[path];
  data.progress.tasks[path] = done ? { done: true, doneAt: new Date().toISOString() } : { done: false };
  ui.error = '';
  render();
  try {
    const res = await fetch('/api/progress/task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: path, done }),
    });
    if (res.status >= 400 && res.status < 500) {
      // The server understood and refused, typically a task an edited
      // curriculum no longer has, so a running server isn't the problem.
      rollback(path, previous);
      ui.error = "Couldn't save that change. The curriculum may have changed; reload the page.";
      return render();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data.progress = await res.json();
  } catch {
    rollback(path, previous);
    ui.error = "Couldn't save that change. Is the server still running?";
  }
  render();
}

app.addEventListener('change', event => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.dataset.path) void setTask(target.dataset.path, target.checked);
});

app.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest('[data-dismiss]')) {
    ui.error = '';
    render();
    return;
  }
  const button = event.target.closest('[data-toggle]');
  if (!(button instanceof HTMLElement) || !button.dataset.toggle) return;
  const path = button.dataset.toggle;
  if (button.getAttribute('aria-expanded') === 'true') {
    ui.opened.delete(path);
    ui.closed.add(path);
  } else {
    ui.opened.add(path);
    ui.closed.delete(path);
  }
  render();
});

window.addEventListener('hashchange', () => {
  ui.chapterId = chapterFromHash();
  window.scrollTo(0, 0);
  render();
});

/** @param {string} url */
async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function start() {
  try {
    const [curriculum, progress] = await Promise.all([getJson('/api/curriculum'), getJson('/api/progress')]);
    data = { curriculum, progress };
  } catch {
    app.replaceChildren(h('div', { class: 'banner', role: 'alert' },
      h('p', {}, "Couldn't load the curriculum. Is the server running? Start it with npm start.")));
    return;
  }
  document.title = data.curriculum.title;
  ui.chapterId = chapterFromHash();
  render();
}

void start();
