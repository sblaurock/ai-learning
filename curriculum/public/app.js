// @ts-check
import { formatDate, h, note, srOnly, statusMark } from './dom.js';
import {
  chapterStats, firstUnfinishedTask, formatMinutes, isSectionDone,
  isTaskDone, overallStats, own, reviewTasks, sectionMinutes, taskPath,
} from './model.js';
import { answeredCount, hasWritten, newSession, quizCard, quizView } from './quiz-view.js';

/**
 * @typedef {import('./model.js').Curriculum} Curriculum
 * @typedef {import('./model.js').Chapter} Chapter
 * @typedef {import('./model.js').Section} Section
 * @typedef {import('./model.js').Task} Task
 * @typedef {import('./model.js').Progress} Progress
 * @typedef {import('./model.js').ChapterQuiz} ChapterQuiz
 * @typedef {import('./model.js').Attempt} Attempt
 * @typedef {import('./quiz-view.js').QuizSession} QuizSession
 */

const app = /** @type {HTMLElement} */ (document.getElementById('app'));

/** @type {{ curriculum: Curriculum, progress: Progress, quizzes: { chapters: Record<string, ChapterQuiz> } }} */
let data;

// Tasks the reader has opened or closed by hand. Tracking "closed" separately
// lets them close the auto-opened next task without it springing back.
const ui = {
  chapterId: '',
  opened: /** @type {Set<string>} */ (new Set()),
  closed: /** @type {Set<string>} */ (new Set()),
  error: '',
  view: /** @type {'chapter' | 'quiz'} */ ('chapter'),
  // The quiz in progress. Kept across a visit to the chapter and back, and
  // lost on reload.
  quiz: /** @type {QuizSession | null} */ (null),
  // A task to bring into view after the next render: the target of a Restudy link.
  scrollTo: '',
};

/**
 * Required chapters are numbered and optional ones lettered, so both sit in
 * the same column while the letters say they're a separate, unordered set.
 * @param {Chapter} chapter
 */
function chapterMarker(chapter) {
  const group = data.curriculum.chapters.filter(c => Boolean(c.optional) === Boolean(chapter.optional));
  const index = group.indexOf(chapter);
  return chapter.optional ? String.fromCharCode(65 + index) : String(index + 1);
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

/**
 * A duration shown compactly but read out in words, since a screen reader may
 * say "45m" as "45 metres".
 * @param {number} minutes
 */
function duration(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  const plural = (/** @type {number} */ n, /** @type {string} */ unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const spoken = [hours > 0 && plural(hours, 'hour'), rest > 0 && plural(rest, 'minute')].filter(Boolean).join(' ');
  return h('span', {}, h('span', { 'aria-hidden': 'true' }, formatMinutes(minutes)), srOnly(spoken));
}

const optionalTag = () => h('span', { class: 'tag' }, 'Optional');

function currentChapter() {
  return data.curriculum.chapters.find(c => c.id === ui.chapterId) ?? data.curriculum.chapters[0];
}

/** @param {Chapter} chapter @returns {ChapterQuiz | undefined} */
const quizFor = chapter => own(data.quizzes.chapters, chapter.id);
/** @param {Chapter} chapter @returns {Attempt[]} */
const history = chapter => own(data.progress.quizzes, chapter.id)?.attempts ?? [];

/** Reads the hash: "#models" is a chapter, and "#models/quiz" its quiz. */
function route() {
  // Chapter IDs are validated slugs, so they never need decoding, and
  // decoding a malformed hash would throw.
  const [id, view] = location.hash.slice(1).split('/');
  const chapter = data.curriculum.chapters.find(c => c.id === id) ?? data.curriculum.chapters[0];
  const quiz = quizFor(chapter);
  ui.chapterId = chapter.id;
  ui.view = view === 'quiz' && quiz ? 'quiz' : 'chapter';
  if (ui.view === 'quiz' && quiz && ui.quiz?.chapterId !== chapter.id) {
    ui.quiz = newSession(chapter, quiz, history(chapter), Math.random);
  }
}

/** A task's title as the chapter shows it: one-task sections go by the section's title. @param {string} path */
function taskTitle(path) {
  const [, sectionId, taskId] = path.split('/');
  const section = currentChapter().sections.find(s => s.id === sectionId);
  const task = section?.tasks.find(t => t.id === taskId);
  if (!section || !task) return path;
  return section.tasks.length === 1 ? section.title : `${section.title}: ${task.title}`;
}

/** @param {string} path @param {string | null} next */
function isOpen(path, next) {
  return ui.opened.has(path) || (path === next && !ui.closed.has(path));
}

function errorBanner() {
  if (!ui.error) return null;
  return h('div', { class: 'banner', role: 'alert' },
    h('p', {}, ui.error),
    h('button', { type: 'button', class: 'text-button', 'data-dismiss': '' }, 'Dismiss'));
}

/**
 * The curriculum's intro, behind a (?) beside the title. It's a native
 * popover, so the browser handles Escape and clicking away; the script below
 * adds opening on hover.
 */
function about() {
  const text = data.curriculum.intro;
  if (!text) return [];
  return [
    h('button', {
      type: 'button', class: 'about-button', 'data-about': '', 'aria-expanded': 'false', 'aria-controls': 'about',
      'aria-label': 'About this curriculum', 'data-focus-key': 'about',
    }, '?'),
    h('div', { id: 'about', class: 'about', popover: 'auto', role: 'dialog', 'aria-labelledby': 'about-heading' },
      h('p', { class: 'eyebrow', id: 'about-heading' }, 'About this curriculum'),
      ...text.split(/\n{2,}/).map(paragraph => h('p', {}, paragraph))),
  ];
}

function masthead() {
  const { tasksDone, tasksTotal } = overallStats(data.progress, data.curriculum);
  return h('header', { class: 'masthead' },
    h('div', { class: 'title' }, h('h1', {}, data.curriculum.title), ...about()),
    h('div', { class: 'overall' },
      h('span', {}, `${tasksDone} of ${tasksTotal} tasks done`),
      progressBar(tasksDone, tasksTotal, 'tasks')));
}

/** @param {Chapter} chapter */
function chapterLink(chapter) {
  const stats = chapterStats(data.progress, chapter, quizFor(chapter));
  const current = chapter.id === ui.chapterId;
  const marker = chapterMarker(chapter);
  return h('li', {},
    h('a', {
      href: `#${chapter.id}`, 'data-focus-key': `chapter:${chapter.id}`,
      class: current ? 'chapter-link current' : 'chapter-link', 'aria-current': current ? 'page' : undefined,
    },
    h('span', { class: 'chapter-number' }, marker),
    h('span', { class: 'chapter-name' }, chapter.title),
    statusMark(stats.stepsDone, stats.stepsTotal),
    srOnly(`, ${stats.sectionsDone} of ${stats.sectionsTotal} sections done${stats.hasQuiz ? (stats.quizPassed ? ', quiz passed' : ', quiz not passed yet') : ''}`)));
}

function sidebar() {
  const required = data.curriculum.chapters.filter(c => !c.optional);
  const optional = data.curriculum.chapters.filter(c => c.optional);
  return h('nav', { class: 'sidebar', 'aria-label': 'Chapters' },
    h('ol', { class: 'chapter-list' }, ...required.map(chapterLink)),
    optional.length > 0 && h('p', { class: 'eyebrow list-heading' }, 'Optional'),
    optional.length > 0 && h('ul', { class: 'chapter-list' }, ...optional.map(chapterLink)),
    data.curriculum.checked && h('p', { class: 'checked' }, `Content checked ${data.curriculum.checked}`));
}

/**
 * Several panels can be open at once, so each button names its task for
 * screen readers, which otherwise list identical "Mark as complete" buttons.
 * @param {string} path @param {string} title @param {boolean} done @param {string | undefined} doneAt
 */
function taskActions(path, title, done, doneAt) {
  if (!done) {
    return h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'button', 'data-complete': path, 'data-focus-key': `complete:${path}` },
        'Mark as complete', srOnly(`: ${title}`)));
  }
  return h('div', { class: 'actions' },
    h('p', { class: 'completed' }, doneAt ? `Completed ${formatDate(doneAt)}` : 'Completed'),
    h('button', { type: 'button', class: 'text-button', 'data-undo': path, 'data-focus-key': `undo:${path}` },
      'Mark as not complete', srOnly(`: ${title}`)));
}

/**
 * One task: a row that opens to its links, notes and the button that marks it
 * complete. A one-task section uses this too, titled by the section, so it
 * reads as one item rather than a header over a one-item list.
 * @param {Chapter} chapter @param {Section} section @param {Task} task
 * @param {{ title: string, next: string | null, heading?: boolean, summary?: string, optional?: boolean, review?: ReadonlySet<string> }} options
 */
function taskView(chapter, section, task, { title, next, heading = false, summary, optional = false, review = new Set() }) {
  const path = taskPath(chapter, section, task);
  const progress = data.progress.tasks[path];
  const done = isTaskDone(data.progress, path);
  const isNext = path === next;
  const open = isOpen(path, next);
  // Collision-free only because the ID slug pattern forbids "--" inside an ID.
  const panelId = `panel-${path.replaceAll('/', '--')}`;
  const links = task.links ?? [];

  const row = h('button', {
    type: 'button', class: 'task-row', 'data-toggle': path, 'data-focus-key': `row:${path}`,
    'aria-expanded': String(open), 'aria-controls': open ? panelId : undefined,
  },
  statusMark(done ? 1 : 0, 1, isNext),
  h('span', { class: 'task-title' }, srOnly(done ? 'Done: ' : isNext ? 'Next: ' : ''), title),
  optional && optionalTag(),
  review.has(path) && h('span', { class: 'tag review' }, 'Review'),
  h('span', { class: 'time' }, duration(task.minutes)),
  h('span', { class: 'chevron', 'aria-hidden': 'true' }));

  const classes = ['task', done && 'done', open && 'open'].filter(Boolean).join(' ');
  return h('div', { class: classes },
    heading ? h('h3', {}, row) : row,
    summary && h('p', { class: 'summary indented' }, summary),
    open && h('div', { class: 'panel', id: panelId },
      links.length > 0 && h('ul', { class: 'links' }, ...links.map(link =>
        h('li', {}, h('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, link.label, srOnly(' (opens in a new tab)'))))),
      note('Read', task.read),
      note('Skip', task.skip),
      note('Check yourself', task.check, 'check-yourself'),
      taskActions(path, title, done, progress?.doneAt)));
}

/** @param {Chapter} chapter @param {Section} section @param {string | null} next @param {ReadonlySet<string>} review */
function sectionView(chapter, section, next, review) {
  const className = isSectionDone(data.progress, chapter, section) ? 'section done' : 'section';

  if (section.tasks.length === 1) {
    return h('section', { class: className },
      taskView(chapter, section, section.tasks[0], {
        title: section.title, heading: true, summary: section.summary, next, optional: section.optional, review,
      }));
  }

  const doneCount = section.tasks.filter(task => isTaskDone(data.progress, taskPath(chapter, section, task))).length;
  return h('section', { class: className },
    h('header', { class: 'section-header' },
      statusMark(doneCount, section.tasks.length),
      h('h3', {}, section.title),
      section.optional && optionalTag(),
      h('span', { class: 'time' }, `${doneCount} of ${section.tasks.length} · `, duration(sectionMinutes(section)))),
    section.summary && h('p', { class: 'summary indented' }, section.summary),
    h('ul', { class: 'tasks' }, ...section.tasks.map(task =>
      h('li', {}, taskView(chapter, section, task, { title: task.title, next, review })))));
}

/** @param {Chapter} chapter */
function chapterView(chapter) {
  const quiz = quizFor(chapter);
  const stats = chapterStats(data.progress, chapter, quiz);
  const next = firstUnfinishedTask(data.progress, chapter);
  const review = reviewTasks(history(chapter), quiz);
  const marker = chapterMarker(chapter);
  const allSections = stats.sectionsDone === stats.sectionsTotal;
  const status = !allSections ? `${stats.sectionsDone} of ${stats.sectionsTotal} sections done`
    : !quiz ? `All ${stats.sectionsTotal} sections done`
    : stats.quizPassed ? `All ${stats.sectionsTotal} sections done and the quiz passed`
    : `All ${stats.sectionsTotal} sections done; the quiz is next`;
  return h('main', { class: 'chapter' },
    h('header', { class: 'chapter-header' },
      h('p', { class: 'eyebrow' }, chapter.optional ? `Optional chapter ${marker}` : `Chapter ${marker}`),
      h('h2', {}, chapter.title),
      chapter.summary && h('p', { class: 'lede' }, chapter.summary),
      h('div', { class: 'chapter-progress' },
        progressBar(stats.stepsDone, stats.stepsTotal, quiz ? 'steps' : 'tasks'),
        h('span', {}, `${status} · about `, duration(stats.minutes)))),
    ...chapter.sections.map(section => sectionView(chapter, section, next, review)),
    quiz && quizCard(chapter, quiz, history(chapter), next === null && !stats.quizPassed,
      ui.quiz?.chapterId === chapter.id && ui.quiz.phase !== 'results'));
}

/**
 * The control to focus for a key. A task's complete and undo buttons replace
 * each other, and its panel can fold away, so when the control itself is gone
 * fall back to its counterpart, then to the task's row.
 * @param {string} key
 */
function focusTarget(key) {
  const find = (/** @type {string} */ k) => /** @type {HTMLElement | null} */ (app.querySelector(`[data-focus-key="${CSS.escape(k)}"]`));
  const [kind, path] = key.split(':');
  if (kind !== 'complete' && kind !== 'undo') return find(key);
  return find(key) ?? find(`${kind === 'complete' ? 'undo' : 'complete'}:${path}`) ?? find(`row:${path}`);
}

/** @param {string} [focusKey] where focus should land when the control that had it is gone */
function render(focusKey) {
  // The whole page is rebuilt on each change, so put keyboard focus back on
  // the control that had it. Removing an open popover hides it without a
  // toggle event, so reopen it rather than let it vanish under the reader
  // with its state left behind.
  const key = focusKey ?? (document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focusKey : undefined);
  const aboutWasOpen = Boolean(aboutPopover()?.matches(':popover-open'));
  const chapter = currentChapter();
  const quiz = quizFor(chapter);
  const main = ui.view === 'quiz' && quiz && ui.quiz
    ? quizView(chapter, chapterMarker(chapter), quiz, ui.quiz, taskTitle)
    : chapterView(chapter);
  app.replaceChildren(errorBanner() ?? '', masthead(), h('div', { class: 'layout' }, sidebar(), main));
  if (aboutWasOpen) showAbout();
  if (key) focusTarget(key)?.focus();
  if (ui.scrollTo) {
    const row = focusTarget(`row:${ui.scrollTo}`);
    ui.scrollTo = '';
    row?.scrollIntoView({ block: 'center' });
    row?.focus();
  }
}

/**
 * Submits the attempt. The first submit shows the answers with a checklist,
 * and the second saves. On any failure the answers stay put for a retry.
 */
async function submitQuiz() {
  const session = ui.quiz;
  if (!session || session.saving) return;
  const quiz = quizFor(currentChapter());
  // A draw with no written questions has nothing to self-grade, so it saves at once.
  if (session.phase === 'answering' && quiz && hasWritten(quiz, session)) {
    session.phase = 'self-grading';
    session.error = '';
    render('self-grading');
    window.scrollTo(0, 0);
    return;
  }
  const retryKey = session.phase === 'answering' ? 'submit' : 'save-self';
  session.saving = true;
  session.error = '';
  render(retryKey);
  try {
    const res = await fetch(`/api/quizzes/${session.chapterId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: session.questions, choices: session.choices, free: session.free,
        self: session.self,
      }),
    });
    if (res.ok) {
      const body = await res.json();
      session.attempt = body.attempt;
      data.progress = body.progress;
      session.phase = 'results';
    } else {
      // Never suggest a reload: it would throw away written answers that may
      // have taken the student a long time.
      session.error = res.status === 413
        ? 'Your written answers are too long to save. Shorten the longest ones and try again.'
        : "Couldn't save the attempt; the quiz may have changed on the server. Your answers are still here, so copy any you want to keep.";
    }
  } catch {
    session.error = "Couldn't reach the server. Is it still running? Your answers are still here.";
  }
  session.saving = false;
  if (session.phase === 'results') {
    render('result');
    window.scrollTo(0, 0);
  } else {
    render(retryKey);
  }
}

/**
 * Undoes an optimistic change, including whether the task was open, so a
 * failed save leaves the page as it was.
 * @param {string} path @param {Progress['tasks'][string] | undefined} previous @param {boolean} wasOpened
 */
function rollback(path, previous, wasOpened) {
  if (previous === undefined) delete data.progress.tasks[path];
  else data.progress.tasks[path] = previous;
  if (wasOpened) ui.opened.add(path);
  else ui.opened.delete(path);
}

/** @param {string} path @param {boolean} done */
async function setTask(path, done) {
  // Optimistic: show the change at once, and undo it if the save fails.
  const previous = data.progress.tasks[path];
  const wasOpened = ui.opened.has(path);
  data.progress.tasks[path] = done ? { done: true, doneAt: new Date().toISOString() } : { done: false };
  ui.error = '';
  // A finished task folds away so the next one, which opens by default, is
  // the thing in view. Focus stays on the finished task's row rather than
  // jumping, so a keyboard user keeps their place.
  if (done) ui.opened.delete(path);
  else ui.opened.add(path);
  const focusKey = done ? `row:${path}` : `complete:${path}`;
  render(focusKey);
  try {
    const res = await fetch('/api/progress/task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: path, done }),
    });
    if (res.status >= 400 && res.status < 500) {
      // The server understood and refused, typically a task an edited
      // curriculum no longer has, so a running server isn't the problem.
      rollback(path, previous, wasOpened);
      ui.error = "Couldn't save that change. The curriculum may have changed; reload the page.";
      return render();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data.progress = await res.json();
  } catch {
    rollback(path, previous, wasOpened);
    ui.error = "Couldn't save that change. Is the server still running?";
  }
  render();
}

/** @param {string} path */
function toggleTask(path) {
  const open = app.querySelector(`[data-toggle="${CSS.escape(path)}"]`)?.getAttribute('aria-expanded') === 'true';
  if (open) {
    ui.opened.delete(path);
    ui.closed.add(path);
  } else {
    ui.opened.add(path);
    ui.closed.delete(path);
  }
  render();
}

app.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  /** @param {string} name */
  const control = name => /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target).closest(`[data-${name}]`));
  let el;
  if (control('dismiss')) {
    ui.error = '';
    render();
  } else if ((el = control('complete'))) {
    void setTask(String(el.dataset.complete), true);
  } else if ((el = control('undo'))) {
    void setTask(String(el.dataset.undo), false);
  } else if (control('new-attempt')) {
    // The link's own navigation follows, and route() then starts a fresh
    // attempt. A card with a quiz in progress resumes it instead, so it
    // carries no data-new-attempt.
    ui.quiz = null;
  } else if (control('submit') || control('save-self')) {
    void submitQuiz();
  } else if (control('retake')) {
    const chapter = currentChapter();
    const quiz = quizFor(chapter);
    if (quiz) ui.quiz = newSession(chapter, quiz, history(chapter), Math.random);
    render('quiz-title');
    window.scrollTo(0, 0);
  } else if ((el = control('restudy'))) {
    const path = String(el.dataset.restudy);
    ui.opened.add(path);
    ui.closed.delete(path);
    ui.scrollTo = path;
  } else if ((el = control('toggle'))) {
    toggleTask(String(el.dataset.toggle));
  }
});

// Answers are recorded without re-rendering, which would reset the caret and
// the scroll. Only the answered count and the Submit button change.
app.addEventListener('input', event => {
  const session = ui.quiz, target = event.target;
  if (!session || session.saving) return;
  if (target instanceof HTMLInputElement && target.dataset.self) {
    const marks = own(session.self, target.dataset.self);
    if (marks) marks[Number(target.dataset.point)] = target.checked;
    return;
  }
  if (target instanceof HTMLTextAreaElement && target.dataset.free) session.free[target.dataset.free] = target.value;
  else if (target instanceof HTMLInputElement && target.dataset.choice) session.choices[target.dataset.choice] = Number(target.value);
  else return;
  const quiz = quizFor(currentChapter());
  if (!quiz) return;
  const answered = answeredCount(session, quiz), total = session.questions.length;
  const count = app.querySelector('#quiz-answered');
  const text = `${answered} of ${total} answered`;
  // Rewriting identical text would make some screen readers repeat it on every keystroke.
  if (count && count.textContent !== text) count.textContent = text;
  const submit = /** @type {HTMLButtonElement | null} */ (app.querySelector('[data-submit]'));
  if (submit) submit.disabled = answered < total;
});

// The about popover opens on hover and closes when the pointer leaves both the
// (?) and the card, after a pause long enough to cross the gap between them.
// A click pins it open, so a hover-opened card doesn't close under the click
// meant to keep it, and keyboard and touch users get it too. The browser
// still closes it on Escape or a click elsewhere.
const aboutHover = { pinned: false, timer: 0, closeOnClick: /** @type {boolean | null} */ (null) };
const aboutPopover = () => /** @type {HTMLElement | null} */ (app.querySelector('#about'));
const isAboutPart = (/** @type {EventTarget | null} */ target) =>
  target instanceof Element && (target.matches('[data-about]') || target.id === 'about');

function showAbout() {
  const popover = aboutPopover();
  if (popover && !popover.matches(':popover-open')) popover.showPopover();
}

// mouseenter and mouseleave don't bubble, so catch them in the capture phase;
// the elements are rebuilt on every render, so they can't hold listeners.
app.addEventListener('mouseenter', event => {
  if (!isAboutPart(event.target)) return;
  clearTimeout(aboutHover.timer);
  showAbout();
}, true);

app.addEventListener('mouseleave', event => {
  if (!isAboutPart(event.target) || aboutHover.pinned) return;
  aboutHover.timer = window.setTimeout(() => aboutPopover()?.hidePopover(), 200);
}, true);

// Pressing the (?) counts as a click outside the popover, so the browser closes
// it before the click arrives. Note at pointer-down whether it was pinned open,
// so that click closes it rather than reopening it. A keyboard click has no
// pointer-down and reads the state directly.
app.addEventListener('pointerdown', event => {
  if (!(event.target instanceof Element) || !event.target.closest('[data-about]')) return;
  aboutHover.closeOnClick = aboutHover.pinned && Boolean(aboutPopover()?.matches(':popover-open'));
}, true);

app.addEventListener('click', event => {
  if (!(event.target instanceof Element) || !event.target.closest('[data-about]')) return;
  const popover = aboutPopover();
  const close = aboutHover.closeOnClick ?? (aboutHover.pinned && Boolean(popover?.matches(':popover-open')));
  aboutHover.closeOnClick = null;
  clearTimeout(aboutHover.timer);
  if (close) {
    if (popover?.matches(':popover-open')) popover.hidePopover();
  } else {
    aboutHover.pinned = true;
    showAbout();
  }
});

// Popovers don't bubble their toggle events either.
app.addEventListener('beforetoggle', event => {
  const popover = event.target;
  if (!(event instanceof ToggleEvent) || !(popover instanceof HTMLElement) || popover.id !== 'about') return;
  app.querySelector('[data-about]')?.setAttribute('aria-expanded', String(event.newState === 'open'));
  if (event.newState === 'closed') {
    aboutHover.pinned = false;
    return;
  }
  placeAbout(popover);
}, true);

/** Puts the popover under the title; its margin sets the gap. @param {HTMLElement} popover */
function placeAbout(popover) {
  const title = /** @type {HTMLElement} */ (popover.closest('.title'));
  const rect = title.getBoundingClientRect();
  popover.style.top = `${rect.bottom + window.scrollY}px`;
  popover.style.left = `${rect.left + window.scrollX}px`;
}

window.addEventListener('resize', () => {
  const popover = aboutPopover();
  if (popover?.matches(':popover-open')) placeAbout(popover);
});

window.addEventListener('hashchange', () => {
  route();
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
    const [curriculum, progress, quizzes] = await Promise.all([getJson('/api/curriculum'), getJson('/api/progress'), getJson('/api/quizzes')]);
    data = { curriculum, progress, quizzes };
  } catch {
    app.replaceChildren(h('div', { class: 'banner', role: 'alert' },
      h('p', {}, "Couldn't load the curriculum. Is the server running? Start it with npm start.")));
    return;
  }
  document.title = data.curriculum.title;
  route();
  render();
}

void start();
