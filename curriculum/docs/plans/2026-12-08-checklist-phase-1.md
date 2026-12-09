# Curriculum Checklist (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local browser checklist that runs a JSON curriculum (chapters → sections → tasks) and saves progress to a JSON file on disk, shipped with the AI Engineering curriculum.

**Architecture:** A zero-runtime-dependency Node server, run directly as TypeScript, serves one static page and three JSON routes. Progress lives in memory on the server and is written atomically on each change. The page is plain JavaScript (type-checked through JSDoc) that renders from the curriculum and progress, sharing a pure calculation module with the tests.

**Tech Stack:** Node ≥ 23.6 (native type stripping), TypeScript 7 for `tsc --noEmit` only, `node:test`, vanilla HTML/CSS/JS, Source Sans 3 (bundled woff2).

**Spec:** `curriculum/docs/design.md`. Read it before starting any task.

## Global Constraints

- All paths below are relative to `ai-learning/curriculum/` unless they start with `ai-learning/`.
- Node `>=23.6`. No runtime dependencies. Dev dependencies are exactly `typescript` and `@types/node`.
- TypeScript must be erasable syntax only: no `enum`, no `namespace`, no constructor parameter properties. `tsconfig.json` enforces this with `erasableSyntaxOnly`.
- Relative TypeScript imports include the `.ts` extension (`./lib/app.ts`). Imports of `public/model.js` use `.js`.
- Browser code is plain JS with `// @ts-check` on line 1 and JSDoc types. No build step, no framework.
- The server listens on `127.0.0.1` only.
- Curriculum text is never inserted as HTML. Build DOM nodes; strings become text nodes.
- Comments explain why, not what. Never write a number in a comment that the code beside it could recompute (contrast ratios, sizes, counts).
- The user's real progress file `curricula/*.progress.json` is never committed.
- Commit after each task on the `curriculum` branch. End every commit message with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 1: Project scaffold and the progress model

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `public/model.js`
- Create: `test/fixtures.ts`, `test/model.test.ts`

**Interfaces:**
- Produces (from `public/model.js`, used by every later task):
  - JSDoc types `Link`, `Task`, `Section`, `Chapter`, `Curriculum`, `TaskProgress`, `Progress`, `ChapterStats`. TypeScript imports them with `import type { Curriculum } from '../public/model.js'`.
  - `taskPath(chapter, section, task): string` returns `"chapterId/sectionId/taskId"`.
  - `allTaskPaths(curriculum): string[]`
  - `isTaskDone(progress, path): boolean`
  - `isSectionDone(progress, chapter, section): boolean`
  - `sectionMinutes(section): number`
  - `requiredSections(chapter): Section[]`
  - `chapterStats(progress, chapter): ChapterStats`, where `ChapterStats` is `{ sectionsDone, sectionsTotal, tasksDone, tasksTotal, minutes, done }`
  - `overallStats(progress, curriculum): { tasksDone, tasksTotal }`
  - `firstUnfinishedTask(progress, chapter): string | null`
  - `formatMinutes(minutes): string`
- Produces (from `test/fixtures.ts`): `sampleCurriculum(): Curriculum`, `emptyProgress(): Progress` and `progressWith(...paths: string[]): Progress`

- [ ] **Step 1: Create the project files**

`package.json`:

```json
{
  "name": "curriculum",
  "private": true,
  "type": "module",
  "description": "A local browser checklist for working through a curriculum, with progress saved to disk",
  "engines": { "node": ">=23.6" },
  "scripts": {
    "start": "node server.ts curricula/ai-engineering.json",
    "test": "node --test test/*.test.ts",
    "typecheck": "tsc -p ."
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "esnext",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "lib": ["esnext", "dom", "dom.iterable"],
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "allowJs": true,
    "checkJs": true,
    "allowImportingTsExtensions": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true
  },
  "include": ["server.ts", "lib/**/*.ts", "test/**/*.ts", "public/**/*.js"]
}
```

`.gitignore`:

```
node_modules/
# Real progress is personal; only the .progress.example.json starting points are committed.
curricula/*.progress.json
*.tmp-*
```

Then install the dev dependencies:

Run: `npm install --save-dev typescript @types/node`
Expected: `package.json` gains a `devDependencies` block, and `package-lock.json` is created.

- [ ] **Step 2: Write the fixtures and the failing model tests**

`test/fixtures.ts`:

```ts
import type { Curriculum, Progress } from '../public/model.js';

// Small enough to reason about by hand, but it covers every shape the model
// cares about: a one-task section, a multi-task section, an optional section
// and an optional chapter.
export function sampleCurriculum(): Curriculum {
  return {
    id: 'sample',
    title: 'Sample',
    chapters: [
      {
        id: 'one',
        title: 'One',
        sections: [
          { id: 'solo', title: 'Solo', tasks: [{ id: 'watch', title: 'Watch', minutes: 30, links: [{ label: 'Video', url: 'https://example.com/v' }] }] },
          { id: 'pair', title: 'Pair', tasks: [{ id: 'a', title: 'A', minutes: 20 }, { id: 'b', title: 'B', minutes: 70, read: 'All of it', check: 'Why?' }] },
          { id: 'extra', title: 'Extra', optional: true, tasks: [{ id: 'x', title: 'X', minutes: 15 }] },
        ],
      },
      { id: 'two', title: 'Two', sections: [{ id: 'only', title: 'Only', tasks: [{ id: 'c', title: 'C', minutes: 10 }] }] },
      { id: 'later', title: 'Later', optional: true, sections: [{ id: 'more', title: 'More', tasks: [{ id: 'd', title: 'D', minutes: 5 }] }] },
    ],
  };
}

export function emptyProgress(): Progress {
  return { version: 1, tasks: {}, quizzes: {} };
}

export function progressWith(...paths: string[]): Progress {
  const progress = emptyProgress();
  for (const path of paths) progress.tasks[path] = { done: true, doneAt: '2026-12-08T00:00:00.000Z' };
  return progress;
}
```

`test/model.test.ts`:

```ts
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
```

- [ ] **Step 3: Run the tests to confirm they fail**

Run: `npm test`
Expected: FAIL. Node can't find the module `public/model.js`.

- [ ] **Step 4: Implement `public/model.js`**

```js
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
```

- [ ] **Step 5: Run the tests and the type check**

Run: `npm test && npm run typecheck`
Expected: every test in `model.test.ts` passes (9 tests), and `tsc` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore public/model.js test/fixtures.ts test/model.test.ts
git commit -m "Add curriculum scaffold and progress model

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Curriculum loading and validation

**Files:**
- Create: `lib/curriculum.ts`
- Test: `test/curriculum.test.ts`

**Interfaces:**
- Consumes: the `Curriculum` type from `public/model.js`, and `sampleCurriculum()` from `test/fixtures.ts`.
- Produces:
  - `class CurriculumError extends Error { problems: string[] }`, whose `message` is the file name followed by one `  - problem` line per problem.
  - `curriculumProblems(data: unknown): string[]`, which returns an empty array when the data is valid.
  - `validateCurriculum(data: unknown, file?: string): Curriculum`, which throws `CurriculumError`.
  - `loadCurriculum(file: string): Promise<Curriculum>`, which throws `CurriculumError` for unreadable files, invalid JSON or invalid content.

- [ ] **Step 1: Write the failing tests**

`test/curriculum.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CurriculumError, curriculumProblems, loadCurriculum, validateCurriculum } from '../lib/curriculum.ts';
import { sampleCurriculum } from './fixtures.ts';

// These tests build deliberately invalid data, so `any` is the honest type
// for the edit callback: the point is to put wrong types where right ones go.
function broken(edit: (c: any) => void): unknown {
  const curriculum = sampleCurriculum();
  edit(curriculum);
  return curriculum;
}

function assertProblem(data: unknown, fragment: string) {
  const problems = curriculumProblems(data);
  assert.ok(problems.some(p => p.includes(fragment)), `expected a problem containing ${JSON.stringify(fragment)}, got:\n${problems.join('\n')}`);
}

test('the sample curriculum is valid', () => {
  assert.deepEqual(curriculumProblems(sampleCurriculum()), []);
});

test('a non-object file is rejected', () => {
  assert.deepEqual(curriculumProblems([]), ['the file must contain a JSON object']);
});

test('duplicate sibling ids are reported with their location', () => {
  assertProblem(broken(c => { c.chapters[0].sections[1].tasks[1].id = 'a'; }),
    'chapters[0] (one) > sections[1] (pair) > tasks[1] (a): duplicate id "a"');
});

test('the same id in different sections is fine', () => {
  assert.deepEqual(curriculumProblems(broken(c => { c.chapters[0].sections[0].tasks[0].id = 'a'; })), []);
});

test('ids must be lowercase slugs', () => {
  assertProblem(broken(c => { c.chapters[0].id = 'Chapter One'; }), 'id must be a lowercase slug');
});

test('titles are required', () => {
  assertProblem(broken(c => { delete c.chapters[1].sections[0].title; }), 'title must be a non-empty string');
});

test('chapters, sections and tasks must be non-empty arrays', () => {
  assertProblem(broken(c => { c.chapters[1].sections = []; }), 'sections must be a non-empty array');
  assertProblem(broken(c => { c.chapters[1].sections[0].tasks = 'none'; }), 'tasks must be a non-empty array');
});

test('minutes must be a positive whole number', () => {
  for (const minutes of [0, -5, 1.5, '30', undefined]) {
    assertProblem(broken(c => { c.chapters[1].sections[0].tasks[0].minutes = minutes; }), 'minutes must be a positive whole number');
  }
});

test('links must be absolute http(s) URLs', () => {
  for (const url of ['ftp://example.com', 'example.com', '']) {
    assertProblem(broken(c => { c.chapters[0].sections[0].tasks[0].links[0].url = url; }), 'url must be an absolute http(s) URL');
  }
});

test('links are optional', () => {
  assert.deepEqual(curriculumProblems(broken(c => { delete c.chapters[0].sections[0].tasks[0].links; })), []);
});

test('optional must be a boolean', () => {
  assertProblem(broken(c => { c.chapters[0].sections[2].optional = 'yes'; }), 'optional must be true or false');
});

test('every problem is reported, not just the first', () => {
  const data = broken(c => { c.chapters[0].title = ''; c.chapters[1].sections[0].tasks[0].minutes = 0; });
  assert.equal(curriculumProblems(data).length, 2);
});

test('validateCurriculum throws a CurriculumError listing the problems', () => {
  assert.throws(() => validateCurriculum(broken(c => { c.title = ''; }), 'mine.json'), (err: unknown) => {
    assert.ok(err instanceof CurriculumError);
    assert.match(err.message, /^mine\.json is not a valid curriculum:\n {2}- curriculum: title/);
    assert.equal(err.problems.length, 1);
    return true;
  });
});

test('loadCurriculum reads a valid file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'curriculum-'));
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(sampleCurriculum()));
  assert.deepEqual(await loadCurriculum(file), sampleCurriculum());
});

test('loadCurriculum reports invalid JSON as a CurriculumError', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'curriculum-'));
  const file = join(dir, 'bad.json');
  await writeFile(file, '{ "id": ');
  await assert.rejects(loadCurriculum(file), (err: unknown) => err instanceof CurriculumError && /invalid JSON/.test(err.message));
});

test('loadCurriculum reports a missing file as a CurriculumError', async () => {
  await assert.rejects(loadCurriculum('/nonexistent/curriculum.json'), (err: unknown) => err instanceof CurriculumError && /can't read the file/.test(err.message));
});
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `node --test test/curriculum.test.ts`
Expected: FAIL. Node can't find the module `lib/curriculum.ts`.

- [ ] **Step 3: Implement `lib/curriculum.ts`**

```ts
import { readFile } from 'node:fs/promises';
import type { Curriculum } from '../public/model.js';

// Hand-written curricula are the main source of errors, so validation
// collects every problem instead of stopping at the first: one run of the
// server shows everything to fix.
export class CurriculumError extends Error {
  problems: string[];

  constructor(file: string, problems: string[]) {
    super(`${file} is not a valid curriculum:\n${problems.map(p => `  - ${p}`).join('\n')}`);
    this.name = 'CurriculumError';
    this.problems = problems;
  }
}

type Obj = Record<string, unknown>;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const where = (path: string, value: unknown) => (isObj(value) && typeof value.id === 'string' ? `${path} (${value.id})` : path);

export function curriculumProblems(data: unknown): string[] {
  if (!isObj(data)) return ['the file must contain a JSON object'];

  const problems: string[] = [];
  const report = (at: string, message: string) => problems.push(`${at}: ${message}`);

  const checkId = (o: Obj, at: string, siblings: Set<string>) => {
    if (typeof o.id !== 'string' || !SLUG.test(o.id)) return report(at, 'id must be a lowercase slug like "prompt-caching"');
    if (siblings.has(o.id)) report(at, `duplicate id "${o.id}"`);
    siblings.add(o.id);
  };
  const checkText = (o: Obj, key: string, at: string, required: boolean) => {
    if (o[key] === undefined && !required) return;
    if (typeof o[key] !== 'string' || (o[key] as string).trim() === '') report(at, `${key} must be a non-empty string`);
  };
  const checkOptional = (o: Obj, at: string) => {
    if (o.optional !== undefined && typeof o.optional !== 'boolean') report(at, 'optional must be true or false');
  };
  const list = (o: Obj, key: string, at: string): unknown[] => {
    const value = o[key];
    if (Array.isArray(value) && value.length > 0) return value;
    report(at, `${key} must be a non-empty array`);
    return [];
  };

  checkId(data, 'curriculum', new Set());
  checkText(data, 'title', 'curriculum', true);
  checkText(data, 'checked', 'curriculum', false);
  checkText(data, 'intro', 'curriculum', false);

  const chapterIds = new Set<string>();
  list(data, 'chapters', 'curriculum').forEach((chapter, ci) => {
    const chapterAt = where(`chapters[${ci}]`, chapter);
    if (!isObj(chapter)) return report(chapterAt, 'must be an object');
    checkId(chapter, chapterAt, chapterIds);
    checkText(chapter, 'title', chapterAt, true);
    checkText(chapter, 'summary', chapterAt, false);
    checkOptional(chapter, chapterAt);

    const sectionIds = new Set<string>();
    list(chapter, 'sections', chapterAt).forEach((section, si) => {
      const sectionAt = where(`${chapterAt} > sections[${si}]`, section);
      if (!isObj(section)) return report(sectionAt, 'must be an object');
      checkId(section, sectionAt, sectionIds);
      checkText(section, 'title', sectionAt, true);
      checkText(section, 'summary', sectionAt, false);
      checkOptional(section, sectionAt);

      const taskIds = new Set<string>();
      list(section, 'tasks', sectionAt).forEach((task, ti) => {
        const taskAt = where(`${sectionAt} > tasks[${ti}]`, task);
        if (!isObj(task)) return report(taskAt, 'must be an object');
        checkId(task, taskAt, taskIds);
        checkText(task, 'title', taskAt, true);
        if (typeof task.minutes !== 'number' || !Number.isInteger(task.minutes) || task.minutes <= 0) {
          report(taskAt, 'minutes must be a positive whole number');
        }
        for (const key of ['read', 'skip', 'check']) checkText(task, key, taskAt, false);
        if (task.links === undefined) return;
        if (!Array.isArray(task.links)) return report(taskAt, 'links must be an array');
        task.links.forEach((link, li) => {
          const linkAt = `${taskAt} > links[${li}]`;
          if (!isObj(link)) return report(linkAt, 'must be an object');
          checkText(link, 'label', linkAt, true);
          if (typeof link.url !== 'string' || !/^https?:\/\//.test(link.url) || !URL.canParse(link.url)) {
            report(linkAt, 'url must be an absolute http(s) URL');
          }
        });
      });
    });
  });

  return problems;
}

export function validateCurriculum(data: unknown, file = 'curriculum'): Curriculum {
  const problems = curriculumProblems(data);
  if (problems.length > 0) throw new CurriculumError(file, problems);
  // Every field the type promises was checked just above.
  return data as Curriculum;
}

export async function loadCurriculum(file: string): Promise<Curriculum> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    throw new CurriculumError(file, [`can't read the file: ${(err as Error).message}`]);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new CurriculumError(file, [`invalid JSON: ${(err as Error).message}`]);
  }
  return validateCurriculum(data, file);
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npm test && npm run typecheck`
Expected: all tests pass, and `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add lib/curriculum.ts test/curriculum.test.ts
git commit -m "Validate curriculum files, reporting every problem at once

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Progress store

**Files:**
- Create: `lib/progress-store.ts`
- Test: `test/progress-store.test.ts`

**Interfaces:**
- Consumes: the `Progress` type from `public/model.js`.
- Produces:
  - `class UnknownTaskError extends Error`
  - `progressFiles(curriculumFile: string): { real: string; example: string }`
  - `type ProgressStore = { file: string; orphans: string[]; read(): Progress; setTask(id: string, done: boolean): Promise<Progress> }`
  - `openProgressStore(curriculumFile: string, knownIds: ReadonlySet<string>, now?: () => Date): Promise<ProgressStore>`

- [ ] **Step 1: Write the failing tests**

`test/progress-store.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProgressStore, progressFiles, UnknownTaskError } from '../lib/progress-store.ts';

const known = new Set(['one/solo/watch', 'one/pair/a']);
const clock = () => new Date('2026-12-08T19:04:00.000Z');

async function setup(files: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'progress-'));
  for (const [name, value] of Object.entries(files)) await writeFile(join(dir, name), JSON.stringify(value));
  return { dir, curriculum: join(dir, 'sample.json'), real: join(dir, 'sample.progress.json') };
}

const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

test('progress files sit beside the curriculum', () => {
  assert.deepEqual(progressFiles('/x/ai.json'), { real: '/x/ai.progress.json', example: '/x/ai.progress.example.json' });
});

test('the first run copies the example file', async () => {
  const example = { version: 1, tasks: { 'one/pair/a': { done: true } }, quizzes: {} };
  const { curriculum, real } = await setup({ 'sample.progress.example.json': example });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(await readJson(real), example);
  assert.deepEqual(store.read(), example);
});

test('the first run without an example starts empty', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read(), { version: 1, tasks: {}, quizzes: {} });
  assert.deepEqual(await readJson(real), { version: 1, tasks: {}, quizzes: {} });
});

test('an existing progress file is never replaced by the example', async () => {
  const mine = { version: 1, tasks: { 'one/solo/watch': { done: true } }, quizzes: {} };
  const { curriculum } = await setup({
    'sample.progress.example.json': { version: 1, tasks: {}, quizzes: {} },
    'sample.progress.json': mine,
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.read(), mine);
});

test('checking a task records the time and saves it', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  const returned = await store.setTask('one/pair/a', true);
  const expected = { done: true, doneAt: '2026-12-08T19:04:00.000Z' };
  assert.deepEqual(returned.tasks['one/pair/a'], expected);
  assert.deepEqual((await readJson(real)).tasks['one/pair/a'], expected);
});

test('unchecking keeps the entry without a timestamp', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.setTask('one/pair/a', true);
  await store.setTask('one/pair/a', false);
  assert.deepEqual((await readJson(real)).tasks['one/pair/a'], { done: false });
});

test('unknown task ids are rejected and nothing changes', async () => {
  const { curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await assert.rejects(store.setTask('gone/x/y', true), UnknownTaskError);
  assert.deepEqual(store.read().tasks, {});
});

test('orphaned entries are reported and kept through saves', async () => {
  const { curriculum, real } = await setup({
    'sample.progress.json': { version: 1, tasks: { 'gone/x/y': { done: true } }, quizzes: {} },
  });
  const store = await openProgressStore(curriculum, known, clock);
  assert.deepEqual(store.orphans, ['gone/x/y']);
  await store.setTask('one/pair/a', true);
  assert.deepEqual((await readJson(real)).tasks['gone/x/y'], { done: true });
});

test('saving leaves no temporary file behind', async () => {
  const { dir, curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await store.setTask('one/pair/a', true);
  assert.deepEqual((await readdir(dir)).filter(name => name.includes('.tmp-')), []);
});

test('two quick changes both reach the file', async () => {
  const { curriculum, real } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await Promise.all([store.setTask('one/pair/a', true), store.setTask('one/solo/watch', true)]);
  const saved = await readJson(real);
  assert.equal(saved.tasks['one/pair/a'].done, true);
  assert.equal(saved.tasks['one/solo/watch'].done, true);
});

test('a failed save leaves the state as it was', async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory permissions');
  const { dir, curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  await chmod(dir, 0o555);
  try {
    await assert.rejects(store.setTask('one/pair/a', true));
    assert.deepEqual(store.read().tasks, {});
  } finally {
    await chmod(dir, 0o755);
  }
});

test('a progress file without version 1 is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { tasks: {} } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /expected a progress file with "version": 1/);
});

test('a progress file whose tasks are not an object is refused', async () => {
  const { curriculum } = await setup({ 'sample.progress.json': { version: 1, tasks: [] } });
  await assert.rejects(openProgressStore(curriculum, known, clock), /"tasks" must be an object/);
});

test('read() returns a copy, not the live state', async () => {
  const { curriculum } = await setup();
  const store = await openProgressStore(curriculum, known, clock);
  store.read().tasks['one/pair/a'] = { done: true };
  assert.deepEqual(store.read().tasks, {});
});
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `node --test test/progress-store.test.ts`
Expected: FAIL. Node can't find the module `lib/progress-store.ts`.

- [ ] **Step 3: Implement `lib/progress-store.ts`**

```ts
import { constants } from 'node:fs';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import type { Progress } from '../public/model.js';

export class UnknownTaskError extends Error {
  constructor(id: string) {
    super(`unknown task id "${id}"`);
    this.name = 'UnknownTaskError';
  }
}

export type ProgressStore = {
  file: string;
  orphans: string[];
  read(): Progress;
  setTask(id: string, done: boolean): Promise<Progress>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const serialize = (progress: Progress) => `${JSON.stringify(progress, null, 2)}\n`;

export function progressFiles(curriculumFile: string) {
  const base = curriculumFile.replace(/\.json$/, '');
  return { real: `${base}.progress.json`, example: `${base}.progress.example.json` };
}

export async function openProgressStore(
  curriculumFile: string,
  knownIds: ReadonlySet<string>,
  now: () => Date = () => new Date(),
): Promise<ProgressStore> {
  const { real, example } = progressFiles(curriculumFile);
  await createIfMissing(real, example);
  const state = parseProgress(await readFile(real, 'utf8'), real);

  // Kept rather than deleted: an entry only looks orphaned because an ID was
  // edited, and dropping it would lose progress over a typo.
  const orphans = Object.keys(state.tasks).filter(id => !knownIds.has(id));

  // Saves run one at a time so two quick clicks can't interleave on the
  // shared temp file. Each save writes whatever the state is when it runs.
  let queue: Promise<void> = Promise.resolve();
  const save = () => {
    const next = queue.then(() => writeAtomic(real, state));
    queue = next.catch(() => {});
    return next;
  };

  return {
    file: real,
    orphans,
    read: () => structuredClone(state),
    async setTask(id, done) {
      if (!knownIds.has(id)) throw new UnknownTaskError(id);
      const previous = state.tasks[id];
      state.tasks[id] = done ? { done: true, doneAt: now().toISOString() } : { done: false };
      try {
        await save();
      } catch (err) {
        if (previous === undefined) delete state.tasks[id];
        else state.tasks[id] = previous;
        throw err;
      }
      return structuredClone(state);
    },
  };
}

async function createIfMissing(real: string, example: string) {
  try {
    // COPYFILE_EXCL makes "only if missing" a single step, with no gap in
    // which an existing progress file could be overwritten.
    await copyFile(example, real, constants.COPYFILE_EXCL);
    return;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return;
    if (code !== 'ENOENT') throw err;
  }
  // No example to copy: start empty, again without overwriting.
  try {
    await writeFile(real, serialize({ version: 1, tasks: {}, quizzes: {} }), { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

function parseProgress(text: string, file: string): Progress {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  if (!isRecord(data) || data.version !== 1) throw new Error(`${file}: expected a progress file with "version": 1`);
  // Refuse rather than default: starting from {} would erase the file on the next save.
  if (!isRecord(data.tasks)) throw new Error(`${file}: "tasks" must be an object`);
  return {
    version: 1,
    tasks: data.tasks as Progress['tasks'],
    quizzes: isRecord(data.quizzes) ? data.quizzes : {},
  };
}

// A rename within one directory replaces the file in a single step, so a
// crash mid-save leaves the previous file intact, never a truncated one.
async function writeAtomic(file: string, progress: Progress) {
  const temp = `${file}.tmp-${process.pid}`;
  await writeFile(temp, serialize(progress));
  await rename(temp, file);
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npm test && npm run typecheck`
Expected: all tests pass, and `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add lib/progress-store.ts test/progress-store.test.ts
git commit -m "Store progress in a JSON file with atomic, queued writes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: HTTP app and the server entry point

**Files:**
- Create: `lib/app.ts`, `server.ts`
- Test: `test/app.test.ts`

**Interfaces:**
- Consumes:
  - `Curriculum` and `allTaskPaths` from `public/model.js`.
  - `ProgressStore`, `UnknownTaskError` and `openProgressStore` from `lib/progress-store.ts`.
  - `loadCurriculum` and `CurriculumError` from `lib/curriculum.ts`.
  - `sampleCurriculum` from `test/fixtures.ts`.
- Produces:
  - `type AppOptions = { curriculum: Curriculum; store: ProgressStore; publicDir: string; log?: (message: string) => void }`
  - `createApp(options: AppOptions): Server`, an unstarted `node:http` server.
  - The routes the page uses in Task 6:
    - `GET /api/curriculum` returns the `Curriculum`.
    - `GET /api/progress` returns the `Progress`.
    - `POST /api/progress/task` takes `{ id, done }` and returns the updated `Progress`. It answers `400` with `{ error }` and `415` for a request that isn't JSON.

- [ ] **Step 1: Write the failing tests**

`test/app.test.ts`:

```ts
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../lib/app.ts';
import { openProgressStore, type ProgressStore } from '../lib/progress-store.ts';
import { allTaskPaths } from '../public/model.js';
import { sampleCurriculum } from './fixtures.ts';

let server: Server;
let store: ProgressStore;
let port: number;
let base: string;

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'app-'));
  const publicDir = join(dir, 'public');
  await mkdir(publicDir);
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><title>t</title>');
  await writeFile(join(publicDir, 'app.js'), 'export {};');
  // Outside publicDir: must never be served.
  await writeFile(join(dir, 'secret.txt'), 'secret');
  const curriculum = sampleCurriculum();
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(curriculum));
  store = await openProgressStore(file, new Set(allTaskPaths(curriculum)));
  server = createApp({ curriculum, store, publicDir, log: () => {} });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const post = (body: unknown, type = 'application/json') =>
  fetch(`${base}/api/progress/task`, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// fetch() normalises "..", so traversal attempts need a raw request.
function rawGet(path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject).end();
  });
}

test('GET /api/curriculum returns the curriculum', async () => {
  const res = await fetch(`${base}/api/curriculum`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(await res.json(), sampleCurriculum());
});

test('GET /api/progress returns the current progress', async () => {
  const res = await fetch(`${base}/api/progress`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { version: 1, tasks: {}, quizzes: {} });
});

test('POST /api/progress/task saves one task and returns the progress', async () => {
  const res = await post({ id: 'one/pair/a', done: true });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.tasks['one/pair/a'].done, true);
  assert.equal(store.read().tasks['one/pair/a']?.done, true);
});

test('an unknown task id is a 400', async () => {
  const res = await post({ id: 'gone/x/y', done: true });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /unknown task id/);
});

test('a malformed update is a 400', async () => {
  assert.equal((await post({ id: 'one/pair/a', done: 'yes' })).status, 400);
  assert.equal((await post('{ not json')).status, 400);
});

test('a write that is not JSON is a 415', async () => {
  assert.equal((await post('id=one/pair/a&done=true', 'application/x-www-form-urlencoded')).status, 415);
});

test('unknown API routes are a 404', async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/progress`, { method: 'DELETE' })).status, 404);
});

test('static files are served with their type', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const script = await fetch(`${base}/app.js`);
  assert.match(script.headers.get('content-type') ?? '', /^text\/javascript/);
});

test('missing files and unknown types are a 404', async () => {
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/index.php`)).status, 404);
});

test('paths outside the public directory are never served', async () => {
  for (const path of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%2f..%2fetc%2fpasswd']) {
    const res = await rawGet(path);
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(res.body, /secret/);
  }
});

test('other methods on static paths are a 405', async () => {
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
});
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `node --test test/app.test.ts`
Expected: FAIL. Node can't find the module `lib/app.ts`.

- [ ] **Step 3: Implement `lib/app.ts`**

```ts
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { Curriculum } from '../public/model.js';
import { UnknownTaskError, type ProgressStore } from './progress-store.ts';

export type AppOptions = {
  curriculum: Curriculum;
  store: ProgressStore;
  publicDir: string;
  log?: (message: string) => void;
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// A task update is a few dozen bytes; anything near this is not the page talking.
const MAX_BODY_BYTES = 10_000;

export function createApp({ curriculum, store, publicDir, log = console.error }: AppOptions): Server {
  const root = resolve(publicDir);

  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET') return send(res, 405, TYPES['.txt'], 'Method not allowed');
      return await serveStatic(res, pathname);
    } catch (err) {
      log(`request failed: ${err instanceof Error ? err.stack : String(err)}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    }
  });

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (pathname === '/api/curriculum' && req.method === 'GET') return sendJson(res, 200, curriculum);
    if (pathname === '/api/progress' && req.method === 'GET') return sendJson(res, 200, store.read());
    if (pathname === '/api/progress/task' && req.method === 'POST') return setTask(req, res);
    return sendJson(res, 404, { error: 'not found' });
  }

  async function setTask(req: IncomingMessage, res: ServerResponse) {
    // A page on another site can only send JSON after a CORS preflight this
    // server never approves, so requiring it blocks cross-site form posts.
    if (!req.headers['content-type']?.startsWith('application/json')) {
      return sendJson(res, 415, { error: 'expected application/json' });
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return sendJson(res, 400, { error: 'body must be JSON' });
    }
    if (!isTaskUpdate(body)) return sendJson(res, 400, { error: 'expected { "id": string, "done": boolean }' });
    try {
      return sendJson(res, 200, await store.setTask(body.id, body.done));
    } catch (err) {
      if (err instanceof UnknownTaskError) return sendJson(res, 400, { error: err.message });
      throw err;
    }
  }

  async function serveStatic(res: ServerResponse, pathname: string) {
    let relative: string;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      return send(res, 400, TYPES['.txt'], 'Bad request');
    }
    if (relative.endsWith('/')) relative += 'index.html';
    const file = resolve(root, `.${relative}`);
    // resolve() has already collapsed any "..", so a path that ends up
    // outside root was an attempt to read something it shouldn't.
    if (!file.startsWith(root + sep)) return send(res, 404, TYPES['.txt'], 'Not found');
    const type = TYPES[extname(file)];
    if (!type) return send(res, 404, TYPES['.txt'], 'Not found');
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'EISDIR') return send(res, 404, TYPES['.txt'], 'Not found');
      throw err;
    }
    return send(res, 200, type, data);
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, {
    'Content-Type': type,
    // Revalidate every time, so edits to the page or the curriculum show on reload.
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function isTaskUpdate(value: unknown): value is { id: string; done: boolean } {
  if (typeof value !== 'object' || value === null) return false;
  const { id, done } = value as { id?: unknown; done?: unknown };
  return typeof id === 'string' && typeof done === 'boolean';
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
```

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `node --test test/app.test.ts`
Expected: all tests pass.

- [ ] **Step 5: Implement `server.ts`**

```ts
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createApp } from './lib/app.ts';
import { CurriculumError, loadCurriculum } from './lib/curriculum.ts';
import { openProgressStore } from './lib/progress-store.ts';
import { allTaskPaths } from './public/model.js';

const USAGE = 'Usage: node server.ts <curriculum.json> [--port 4321]';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string', default: '4321' } },
});

const file = positionals[0];
if (!file) {
  console.error(USAGE);
  process.exit(1);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`--port must be a whole number from 0 to 65535, not "${values.port}"\n${USAGE}`);
  process.exit(1);
}

try {
  const curriculum = await loadCurriculum(file);
  const store = await openProgressStore(file, new Set(allTaskPaths(curriculum)));
  if (store.orphans.length > 0) {
    console.warn(`${store.file} has progress for tasks no longer in the curriculum. They are kept but not shown:\n${store.orphans.map(id => `  - ${id}`).join('\n')}`);
  }
  const server = createApp({ curriculum, store, publicDir: join(import.meta.dirname, 'public') });
  server.on('error', err => {
    console.error(`Can't listen on port ${port}: ${err.message}`);
    process.exit(1);
  });
  // Loopback only: the server writes files and has no authentication.
  server.listen(port, '127.0.0.1', () => {
    console.log(`${curriculum.title}: http://127.0.0.1:${port}\nProgress is saved to ${store.file}`);
  });
} catch (err) {
  console.error(err instanceof CurriculumError ? err.message : err);
  process.exit(1);
}
```

- [ ] **Step 6: Smoke-test the entry point by hand**

Create a temporary curriculum outside the repo so nothing stray gets committed:

```bash
mkdir -p "$TMPDIR/curriculum-smoke"
node -e 'const f=require("fs");f.writeFileSync(process.argv[1],JSON.stringify({id:"s",title:"Smoke",chapters:[{id:"c",title:"C",sections:[{id:"s",title:"S",tasks:[{id:"t",title:"T",minutes:5}]}]}]}))' "$TMPDIR/curriculum-smoke/smoke.json"
node server.ts "$TMPDIR/curriculum-smoke/smoke.json" --port 4399 &
SERVER=$!
command sleep 1
curl -s http://127.0.0.1:4399/api/progress; echo
curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"c/s/t","done":true}' http://127.0.0.1:4399/api/progress/task; echo
cat "$TMPDIR/curriculum-smoke/smoke.progress.json"
kill $SERVER
node server.ts; echo "exit $?"
echo '{"id":"Bad"}' > "$TMPDIR/curriculum-smoke/bad.json"; node server.ts "$TMPDIR/curriculum-smoke/bad.json"; echo "exit $?"
```

(`command sleep` is deliberate: on this machine `sleep` is aliased to something else.)

Expected:
- The server prints `Smoke: http://127.0.0.1:4399` and the progress file path.
- The first `curl` prints `{"version":1,"tasks":{},"quizzes":{}}`.
- The POST returns progress with `"c/s/t":{"done":true,"doneAt":"…"}`, and the file on disk matches.
- `node server.ts` with no argument prints the usage line and `exit 1`.
- The bad curriculum prints `… is not a valid curriculum:` followed by a list of problems, then `exit 1`.

- [ ] **Step 7: Run everything**

Run: `npm test && npm run typecheck`
Expected: all tests pass, and `tsc` prints nothing.

- [ ] **Step 8: Commit**

```bash
git add lib/app.ts server.ts test/app.test.ts
git commit -m "Serve the page, the curriculum and progress over local HTTP

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The AI Engineering curriculum

**Files:**
- Create: `curricula/ai-engineering.json`, `curricula/ai-engineering.progress.example.json`
- Test: `test/curricula.test.ts`

**Interfaces:**
- Consumes: `loadCurriculum` from `lib/curriculum.ts`.
- Produces: the content that Task 6 renders and that `npm start` serves.

Source material is `~/local/temp/ai-engineering-learning-plan.md`. This JSON is the converted result. It follows these rules:
- Everything about job searching, interviews, Cursor and TypeScript study is removed.
- The dated notes ("Changed Nov 13", "Decided Nov 28") are removed. Where a note gave a reason for a choice, the reason moved into a summary.
- The plan's courses became optional sections in the chapters they fit.
- **Time estimates the plan didn't state are guesses, made to fit each chapter's total.** The user should review them along with the whole file.

- [ ] **Step 1: Write the failing test**

`test/curricula.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadCurriculum } from '../lib/curriculum.ts';

const dir = join(import.meta.dirname, '..', 'curricula');
const names = await readdir(dir);
const curricula = names.filter(name => name.endsWith('.json') && !name.includes('.progress.'));
const examples = names.filter(name => name.endsWith('.progress.example.json'));

test('there is at least one curriculum', () => {
  assert.ok(curricula.length > 0);
});

for (const name of curricula) {
  test(`${name} is a valid curriculum`, async () => {
    await loadCurriculum(join(dir, name));
  });

  test(`${name} has an example progress file`, () => {
    assert.ok(examples.includes(name.replace(/\.json$/, '.progress.example.json')));
  });
}

for (const name of examples) {
  test(`${name} is an empty starting point`, async () => {
    assert.deepEqual(JSON.parse(await readFile(join(dir, name), 'utf8')), { version: 1, tasks: {}, quizzes: {} });
  });
}
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node --test test/curricula.test.ts`
Expected: FAIL with `ENOENT`, because `curricula/` doesn't exist yet.

- [ ] **Step 3: Write `curricula/ai-engineering.progress.example.json`**

```json
{
  "version": 1,
  "tasks": {},
  "quizzes": {}
}
```

- [ ] **Step 4: Write `curricula/ai-engineering.json`**

```json
{
  "id": "ai-engineering",
  "title": "AI Engineering",
  "checked": "November 2026",
  "intro": "A self-paced curriculum for engineers who already use AI coding tools and want to understand what's underneath: how models work, how an agent harness works (by building one), the 2025–26 writing on harness engineering, and evals. Most of it is free; budget about $25–50 of API credit for the projects. Exercises are written in TypeScript with the Anthropic SDK. The Python SDK works the same way if you'd rather use it.\n\nA lot of 2025 tutorials break against today's API. temperature now returns an error. Fixed thinking budgets (budget_tokens) are replaced by adaptive thinking plus an effort setting. Prefilling the start of the model's reply no longer works. Forcing a tool call (tool_choice of any or a named tool) returns an error on the newest models, including Opus 5.5, so use auto and say in the prompt which tool to call. On Opus 5.5 you can't turn thinking off, and the default effort is medium, so set it explicitly. Keep the concepts from older material and check the code against the current docs.",
  "chapters": [
    {
      "id": "models",
      "title": "How models actually work",
      "summary": "From the training pipeline to the API settings that decide an agent's cost and speed.",
      "sections": [
        {
          "id": "deep-dive",
          "title": "Karpathy, Deep Dive into LLMs like ChatGPT",
          "summary": "Still the best single explanation of the full pipeline: pretraining data, tokenization, base models, fine-tuning, RL, and why models hallucinate.",
          "tasks": [
            { "id": "watch", "title": "Watch the video", "minutes": 210, "links": [{ "label": "YouTube", "url": "https://www.youtube.com/watch?v=7xTGNNLPyMI" }] }
          ]
        },
        {
          "id": "microgpt",
          "title": "Transformer intuition, hands-on: microgpt",
          "summary": "About 200 lines of dependency-free Python that trains a tiny GPT on a list of names and samples new ones. Vectors, embeddings and attention are plain list operations here, with no library in the way. If you'd rather watch, Karpathy's \"Let's build GPT\" video covers the same ground.",
          "tasks": [
            { "id": "run", "title": "Run it", "minutes": 15, "links": [{ "label": "Walkthrough", "url": "http://karpathy.github.io/2026/02/12/microgpt/" }, { "label": "Source", "url": "https://gist.github.com/karpathy/8627fe009c40f57531cb18360106ce95" }] },
            { "id": "read", "title": "Read it a section at a time", "minutes": 90, "links": [{ "label": "Let's build GPT (video)", "url": "https://www.youtube.com/watch?v=kCc8FmEb1nY" }], "read": "The walkthrough alongside the source, with Claude explaining any Python and the shape of each value." }
          ]
        },
        {
          "id": "settings",
          "title": "The settings you'll actually use",
          "summary": "Four topics from the Claude API docs that connect how models work to why an agent is slow or expensive. Read only the parts named, and skip anything about older models. Answer each check question out loud from memory before moving on; if you can't, reread that part.",
          "tasks": [
            {
              "id": "context-windows", "title": "Context windows", "minutes": 15,
              "links": [{ "label": "Context windows", "url": "https://platform.claude.com/docs/en/build-with-claude/context-windows" }],
              "read": "All of it except \"Context awareness\".",
              "check": "What counts toward the window, and why is a 1M-token window not a reason to fill it?"
            },
            {
              "id": "prompt-caching", "title": "Prompt caching", "minutes": 35,
              "links": [
                { "label": "Prompt caching", "url": "https://platform.claude.com/docs/en/build-with-claude/prompt-caching" },
                { "label": "Tool use with prompt caching", "url": "https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching" }
              ],
              "read": "Prompt caching: \"How prompt caching works\", \"Pricing\", \"Automatic caching\" and \"Explicit cache breakpoints\", then, under \"Caching strategies and considerations\", \"What invalidates the cache\" and \"Tracking cache performance\". Tool use with prompt caching: all of it (it's short). This is the biggest lever on an agent's cost, and you'll use it in the next chapter.",
              "skip": "The 1-hour cache, pre-warming and the long examples.",
              "check": "What in an agent's request has to stay byte-identical from turn to turn, and which usage fields tell you the cache worked?"
            },
            {
              "id": "thinking-and-effort", "title": "Thinking and effort", "minutes": 25,
              "links": [
                { "label": "Thinking", "url": "https://platform.claude.com/docs/en/build-with-claude/thinking" },
                { "label": "Effort", "url": "https://platform.claude.com/docs/en/build-with-claude/effort" }
              ],
              "read": "Thinking: \"How thinking works\", \"Configuring thinking\", \"Thinking and effort\", \"Thinking with tool use\" and \"Thinking and prompt caching\". Effort: \"How effort works\", the Opus 5.5 and Sonnet 5.5 entries under \"Recommended effort levels\", and \"Effort with tool use\".",
              "skip": "The separate Extended thinking page, which covers budget_tokens, the old approach.",
              "check": "On Opus 5.5, which one setting would you change to make your agent cheaper, what does it trade away, and why shouldn't you change it in the middle of a cached conversation?"
            },
            {
              "id": "tool-use", "title": "Tool use", "minutes": 20,
              "links": [
                { "label": "How tool use works", "url": "https://platform.claude.com/docs/en/agents-and-tools/tool-use/how-tool-use-works" },
                { "label": "Handle tool calls", "url": "https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls" },
                { "label": "Define tools", "url": "https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools" }
              ],
              "read": "All of \"How tool use works\": it explains the loop you'll build in the next chapter. \"Handle tool calls\" for the exact shape of tool_use and tool_result blocks, and for is_error. Skim \"Define tools\" for how to write tool descriptions.",
              "check": "Walk through one full turn of the tool-use loop: what the model returns, what you send back, and how you report a tool that failed."
            }
          ]
        },
        {
          "id": "building-effective-agents",
          "title": "Anthropic, Building Effective Agents",
          "summary": "Sets up the vocabulary for everything after it: what counts as a workflow versus an agent, and the common patterns.",
          "tasks": [
            { "id": "read", "title": "Read it", "minutes": 30, "links": [{ "label": "Building Effective Agents", "url": "https://www.anthropic.com/research/building-effective-agents" }] }
          ]
        },
        {
          "id": "agentic-patterns",
          "title": "Simon Willison, Agentic Engineering Patterns",
          "summary": "A free guide that keeps being updated, written for experienced engineers rather than for people who only prompt their way to an app. Start with these four chapters.",
          "tasks": [
            { "id": "how-coding-agents-work", "title": "How coding agents work", "minutes": 30, "links": [{ "label": "Guide", "url": "https://simonwillison.net/guides/agentic-engineering-patterns/" }] },
            { "id": "subagents", "title": "Subagents", "minutes": 30, "links": [{ "label": "Guide", "url": "https://simonwillison.net/guides/agentic-engineering-patterns/" }] },
            { "id": "red-green-tdd", "title": "Red/green TDD", "minutes": 30, "links": [{ "label": "Guide", "url": "https://simonwillison.net/guides/agentic-engineering-patterns/" }] },
            { "id": "anti-patterns", "title": "Anti-patterns", "minutes": 30, "links": [{ "label": "Guide", "url": "https://simonwillison.net/guides/agentic-engineering-patterns/" }] }
          ]
        }
      ]
    },
    {
      "id": "harness",
      "title": "Build your own harness",
      "summary": "Build a code-editing agent with a loop you write yourself on the Messages API, then add the features real harnesses have. Building one is the fastest way to see what Claude Code is doing under the hood.",
      "sections": [
        {
          "id": "build-an-agent",
          "title": "Thorsten Ball, How to Build an Agent",
          "summary": "A working code-editing agent in about 300 lines of Go: a loop plus three tools. Rebuild it in TypeScript with @anthropic-ai/sdk and no framework. Strands, the SDK's Tool Runner and the Claude Agent SDK all run the agent loop for you, and the loop is what this chapter is meant to teach.",
          "tasks": [
            { "id": "read", "title": "Read the post", "minutes": 45, "links": [{ "label": "How to Build an Agent", "url": "https://ampcode.com/notes/how-to-build-an-agent" }] },
            {
              "id": "rebuild", "title": "Rebuild it in TypeScript: a loop and three tools", "minutes": 180,
              "links": [
                { "label": "the-agent-loop", "url": "https://github.com/georgehanu/the-agent-loop" },
                { "label": "Build a tool-using agent", "url": "https://platform.claude.com/docs/en/agents-and-tools/tool-use/build-a-tool-using-agent" }
              ],
              "read": "If you want a scaffold, the-agent-loop is a six-lesson TypeScript course with no framework. Keep the API's tool-using agent tutorial open as a reference."
            }
          ]
        },
        {
          "id": "harness-features",
          "title": "Add the features real harnesses have",
          "summary": "Every one of these maps to a Claude Code feature you already use.",
          "tasks": [
            { "id": "permission-gate", "title": "A bash tool with a permission gate", "minutes": 60 },
            { "id": "budget", "title": "A step or token budget", "minutes": 30 },
            { "id": "prompt-caching", "title": "Prompt caching", "minutes": 45, "read": "Keep the system prompt and the tool list byte-stable from turn to turn." },
            { "id": "compaction", "title": "Context compaction when the conversation gets long", "minutes": 60 },
            { "id": "sub-agent", "title": "A sub-agent that runs with a fresh context", "minutes": 60 },
            { "id": "traces", "title": "JSONL trace logging", "minutes": 30, "read": "Log every request and response. The evals in chapter 4 are built on these traces." }
          ]
        },
        {
          "id": "pi",
          "title": "Read a real minimal harness: pi",
          "summary": "Mario Zechner's harness is TypeScript, has four tools and a system prompt under 1,000 tokens, and deliberately leaves out MCP, sub-agents and plan mode.",
          "tasks": [
            {
              "id": "read", "title": "Read the post and the source, and compare it to yours", "minutes": 60,
              "links": [{ "label": "pi coding agent", "url": "https://www.mariozechner.at/posts/2025-11-30-pi-coding-agent/" }],
              "read": "The repository reportedly moved to a new GitHub organisation in 2026, so find the current one from the post before cloning."
            }
          ]
        },
        {
          "id": "superpowers",
          "title": "Read the Superpowers source",
          "summary": "Its skills are mostly Markdown. Reading them alongside your own harness shows exactly how skills, hooks and injected context steer the model.",
          "tasks": [
            { "id": "read", "title": "Read the skills and hooks", "minutes": 60, "links": [{ "label": "Superpowers", "url": "https://github.com/obra/superpowers" }] }
          ]
        },
        {
          "id": "strands",
          "title": "Compare with a framework: Strands Agents",
          "optional": true,
          "summary": "Once your own loop works, an hour reading how Strands structures the same pieces makes a useful comparison. In order from least to most abstracted: your own loop on the Messages API, the SDK's Tool Runner, Strands (which adds model providers, multi-agent patterns and Bedrock as its default), and the Claude Agent SDK.",
          "tasks": [
            { "id": "read", "title": "Read how Strands structures the loop", "minutes": 60, "links": [{ "label": "Strands Agents", "url": "https://strandsagents.com/" }] }
          ]
        },
        {
          "id": "coding-agent-course",
          "title": "Building a Coding Agent from Scratch",
          "optional": true,
          "summary": "A more ambitious free course: eight articles and six videos.",
          "tasks": [
            { "id": "work-through", "title": "Work through the course", "minutes": 360, "links": [{ "label": "Course", "url": "https://github.com/decodingai-magazine/building-a-coding-agent-from-scratch-course" }] }
          ]
        },
        {
          "id": "dlai-coding-agents",
          "title": "DeepLearning.AI, Building Coding Agents with Tool Execution",
          "optional": true,
          "summary": "A free short course.",
          "tasks": [
            { "id": "take", "title": "Take the course", "minutes": 81, "links": [{ "label": "Course", "url": "https://www.deeplearning.ai/courses/building-coding-agents-with-tool-execution" }] }
          ]
        }
      ]
    },
    {
      "id": "harness-engineering",
      "title": "Harness engineering",
      "summary": "\"Harness engineering\" is the 2026 term for designing the tools, context, feedback loops and guardrails around a model. Read roughly in order, then build with it.",
      "sections": [
        {
          "id": "context-and-tools",
          "title": "Context and tools",
          "tasks": [
            { "id": "context-engineering", "title": "Effective context engineering for AI agents", "minutes": 30, "links": [{ "label": "Anthropic, Sep 2025", "url": "https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents" }], "read": "All of it. The core idea: context is a scarce budget." },
            { "id": "writing-tools", "title": "Writing effective tools for agents", "minutes": 30, "links": [{ "label": "Anthropic, Sep 2025", "url": "https://www.anthropic.com/engineering/writing-tools-for-agents" }], "read": "All of it: how to design tools for a model rather than for a human." },
            {
              "id": "skills-and-code-execution", "title": "Agent Skills, and Code execution with MCP", "minutes": 45,
              "links": [
                { "label": "Agent Skills", "url": "https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills" },
                { "label": "Code execution with MCP", "url": "https://www.anthropic.com/engineering/code-execution-with-mcp" }
              ],
              "read": "Both posts. The shared idea: load context only when it's needed."
            }
          ]
        },
        {
          "id": "long-running",
          "title": "Long-running agents",
          "tasks": [
            { "id": "effective-harnesses", "title": "Effective harnesses for long-running agents", "minutes": 30, "links": [{ "label": "Anthropic, Nov 2025", "url": "https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents" }], "read": "Then go straight on to the next one: they're a pair." },
            { "id": "harness-design", "title": "Harness design for long-running apps", "minutes": 30, "links": [{ "label": "Anthropic, Mar 2026", "url": "https://www.anthropic.com/engineering/harness-design-long-running-apps" }], "read": "Planner, generator and evaluator agents, and why fresh-context resets beat compaction alone." },
            { "id": "three-patterns", "title": "3 patterns for harnessing Claude's intelligence", "minutes": 20, "links": [{ "label": "Claude blog, Apr 2026", "url": "https://claude.com/blog/harnessing-claudes-intelligence" }], "read": "Strip the harness back as models improve." }
          ]
        },
        {
          "id": "wider-view",
          "title": "The wider view",
          "tasks": [
            { "id": "bockeler", "title": "Böckeler, Harness engineering for coding agent users", "minutes": 40, "links": [{ "label": "Thoughtworks, Apr 2026", "url": "https://martinfowler.com/articles/harness-engineering.html" }], "read": "A useful framework: guides that steer the agent before it acts, and sensors that check its output afterwards." },
            { "id": "openai", "title": "OpenAI, Harness engineering", "minutes": 20, "links": [{ "label": "OpenAI, Feb 2026", "url": "https://openai.com/index/harness-engineering/" }], "read": "The post that coined the term." },
            { "id": "humanlayer", "title": "HumanLayer, Advanced context engineering for coding agents", "minutes": 30, "links": [{ "label": "HumanLayer", "url": "https://www.humanlayer.dev/blog/advanced-context-engineering" }], "read": "The research → plan → implement workflow, a close cousin of Superpowers." },
            { "id": "marmelab", "title": "Marmelab, The State of AI Harness Engineering 2026", "minutes": 30, "links": [{ "label": "Marmelab, Sep 2026", "url": "https://marmelab.com/blog/2026/09/24/the-state-of-ai-harness-engineering-2026.html" }], "read": "The skeptical counterweight. It audited 246 repositories. About 60% of the harnesses big enough to test had neither tests nor evals, and only 4.4% of security rules in public CLAUDE.md files were backed by a real control. Use executable guards, not prose." },
            { "id": "agent-memory", "title": "The components of agent memory", "minutes": 30, "links": [{ "label": "Anthropic, Nov 2026", "url": "https://www.anthropic.com/engineering/components-of-agent-memory" }] }
          ]
        },
        {
          "id": "build",
          "title": "Build",
          "summary": "Put the reading to work on your own tools.",
          "tasks": [
            { "id": "mcp-server", "title": "An MCP server in TypeScript", "minutes": 180, "read": "Pick something from a domain you know well, so the interesting problems are in the tool design rather than the subject." },
            { "id": "skill-and-hook", "title": "One custom skill and one hook for your own workflow", "minutes": 90 },
            { "id": "agent-sdk-port", "title": "Port your chapter 2 agent to the Claude Agent SDK", "minutes": 120, "links": [{ "label": "Claude Agent SDK", "url": "https://code.claude.com/docs/en/agent-sdk" }], "read": "The SDK is the Claude Code harness packaged as a library. Notice what you hand off when you use it." }
          ]
        },
        {
          "id": "agentic-ai-course",
          "title": "Coursera, Agentic AI (Andrew Ng)",
          "optional": true,
          "summary": "Vendor-neutral and in Python, covering reflection, tool use, planning and multi-agent patterns with a strong focus on evals. Take it instead of this chapter's reading if you prefer a structured course; doing both is redundant.",
          "tasks": [
            { "id": "take", "title": "Take the course", "minutes": 600, "links": [{ "label": "Coursera", "url": "https://www.coursera.org/learn/dlai-agentic-ai" }] }
          ]
        },
        {
          "id": "anthropic-academy",
          "title": "Anthropic Academy",
          "optional": true,
          "summary": "Free courses. These are the ones worth taking at this level; skip Claude Code 101.",
          "tasks": [
            { "id": "subagents", "title": "Introduction to subagents", "minutes": 30, "links": [{ "label": "Anthropic Academy", "url": "https://anthropic.skilljar.com/" }] },
            { "id": "agent-skills", "title": "Introduction to agent skills", "minutes": 30, "links": [{ "label": "Anthropic Academy", "url": "https://anthropic.skilljar.com/" }] },
            { "id": "claude-code-in-action", "title": "Claude Code in Action", "minutes": 90, "links": [{ "label": "Anthropic Academy", "url": "https://anthropic.skilljar.com/" }] },
            { "id": "building-with-the-api", "title": "Building with the Claude API (selected parts)", "minutes": 120, "links": [{ "label": "Anthropic Academy", "url": "https://anthropic.skilljar.com/" }] }
          ]
        }
      ]
    },
    {
      "id": "evals",
      "title": "Evals",
      "summary": "Measure your harness: graded tasks, failure traces, one change at a time. Evals are a clear mark of seniority in AI-heavy work, and few people are good at them.",
      "sections": [
        {
          "id": "demystifying-evals",
          "title": "Anthropic, Demystifying evals for AI agents",
          "tasks": [
            { "id": "read", "title": "Read it", "minutes": 45, "links": [{ "label": "Anthropic, Jan 2026", "url": "https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents" }] }
          ]
        },
        {
          "id": "evals-faq",
          "title": "Hamel Husain & Shreya Shankar, AI Evals FAQ",
          "summary": "Free, and centred on error analysis: read your traces before you build any metrics.",
          "tasks": [
            { "id": "read", "title": "Read it", "minutes": 90, "links": [{ "label": "AI Evals FAQ", "url": "https://hamel.dev/blog/posts/evals-faq/" }] }
          ]
        },
        {
          "id": "eval-suite",
          "title": "Build an eval suite for your agent",
          "summary": "Use the chapter 2 agent and its JSONL traces.",
          "tasks": [
            { "id": "write-tasks", "title": "Write about 15 tasks, each graded by tests passing or failing", "minutes": 120 },
            { "id": "run-repeatedly", "title": "Run each task several times", "minutes": 45 },
            { "id": "read-traces", "title": "Read the failure traces", "minutes": 60 },
            { "id": "change-and-remeasure", "title": "Change one thing in the harness and re-measure", "minutes": 60 }
          ]
        },
        {
          "id": "ai-engineering-book",
          "title": "Chip Huyen, AI Engineering (O'Reilly, 2025)",
          "optional": true,
          "summary": "The best book for the vocabulary of evaluation, RAG and agents. Those chapters have held up, though its model examples are dated. About $60.",
          "tasks": [
            { "id": "evaluation", "title": "The evaluation chapters", "minutes": 180 },
            { "id": "rag-and-agents", "title": "The RAG and agents chapter", "minutes": 120 }
          ]
        },
        {
          "id": "dlai-evaluating-agents",
          "title": "DeepLearning.AI, Evaluating AI Agents",
          "optional": true,
          "summary": "A free short course.",
          "tasks": [
            { "id": "take", "title": "Take the course", "minutes": 161, "links": [{ "label": "Course", "url": "https://www.deeplearning.ai/courses/evaluating-ai-agents" }] }
          ]
        }
      ]
    },
    {
      "id": "chat-model",
      "title": "Train your own chat model",
      "optional": true,
      "summary": "For curiosity more than day-to-day work, though the fine-tuning stage connects to harness work: system prompts, chat turns and tool calls are just special tokens the model was fine-tuned to follow. Do microgpt (chapter 1) first, because it makes this code readable. Time-box it to about a weekend: run each stage once and read its code, and don't tune hyperparameters or chase quality.",
      "sections": [
        {
          "id": "nanochat",
          "title": "Karpathy, nanochat",
          "summary": "A minimal, complete ChatGPT-style pipeline: tokenizer, pretraining, supervised fine-tuning and a small web chat page. Its CPU/Apple Silicon script runs on a Mac in a few hours, unattended, and gives a very bad model you can chat with. About $100 for ~4 hours on a rented 8×H100 machine gives a less bad one. The scripts change between versions, so check the repo for the current run commands.",
          "tasks": [
            { "id": "mac-run", "title": "Run it on a Mac: tokenizer → pretraining → fine-tuning → chat", "minutes": 60, "links": [{ "label": "nanochat", "url": "https://github.com/karpathy/nanochat" }], "read": "The time here is your attention, not the training, which can run overnight." },
            { "id": "read-stages", "title": "Read each stage's code", "minutes": 240 }
          ]
        },
        {
          "id": "raschka",
          "title": "Raschka, Build a Large Language Model (From Scratch), chapter 7",
          "optional": true,
          "summary": "A gentler alternative: instruction-tunes GPT-2's pretrained weights on a laptop. It works best read as part of the whole book.",
          "tasks": [
            { "id": "chapter-7", "title": "Work through chapter 7", "minutes": 240, "links": [{ "label": "LLMs-from-scratch", "url": "https://github.com/rasbt/LLMs-from-scratch" }] }
          ]
        }
      ]
    },
    {
      "id": "python",
      "title": "Python fluency",
      "optional": true,
      "summary": "Enough to write small scripts and change Python-first AI material without looking things up. The rest of the curriculum only needs you to read Python.",
      "sections": [
        {
          "id": "tutorial",
          "title": "The official Python tutorial",
          "tasks": [
            { "id": "setup", "title": "Set up a current Python with uv", "minutes": 20, "links": [{ "label": "uv", "url": "https://docs.astral.sh/uv/" }], "read": "macOS ships an old system Python. uv installs and manages current versions per project." },
            { "id": "chapters", "title": "Chapters 3–5 and 9", "minutes": 150, "links": [{ "label": "Python tutorial", "url": "https://docs.python.org/3/tutorial/" }], "read": "The basics, control flow, data structures and classes." }
          ]
        },
        {
          "id": "write-python",
          "title": "Write some Python",
          "tasks": [
            { "id": "small-scripts", "title": "Write five small scripts", "minutes": 60, "read": "Small problems you'd normally solve in JavaScript." },
            { "id": "change-microgpt", "title": "Make one change to microgpt and run it", "minutes": 30, "read": "For example, a different dataset or a bigger context." }
          ]
        }
      ]
    }
  ]
}
```

- [ ] **Step 5: Run the tests**

Run: `npm test`
Expected: all tests pass, including `ai-engineering.json is a valid curriculum`.

- [ ] **Step 6: Commit**

```bash
git add curricula/ai-engineering.json curricula/ai-engineering.progress.example.json test/curricula.test.ts
git commit -m "Add the AI Engineering curriculum and its example progress file

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The page

**Files:**
- Create: `public/index.html`, `public/style.css`, `public/app.js`
- Create: `public/fonts/source-sans-3-latin-wght-normal.woff2`, `public/fonts/OFL.txt`

**Interfaces:**
- Consumes:
  - From `public/model.js`: `chapterStats`, `firstUnfinishedTask`, `formatMinutes`, `isSectionDone`, `isTaskDone`, `overallStats`, `sectionMinutes` and `taskPath`.
  - The HTTP routes from Task 4.
- Produces: the user-facing page. Nothing else depends on it.

The page has no automated DOM tests; the design record says it is checked by hand. The type check covers `app.js`.

- [ ] **Step 1: Download the font and its license**

```bash
mkdir -p public/fonts
curl -fsSL -o public/fonts/source-sans-3-latin-wght-normal.woff2 "https://cdn.jsdelivr.net/fontsource/fonts/source-sans-3:vf@latest/latin-wght-normal.woff2"
curl -fsSL -o public/fonts/OFL.txt "https://raw.githubusercontent.com/adobe-fonts/source-sans/release/LICENSE.md"
file public/fonts/source-sans-3-latin-wght-normal.woff2
head -3 public/fonts/OFL.txt
```

Expected:
- `file` reports `Web Open Font Format (Version 2)`.
- The license starts with an Adobe copyright line and mentions the SIL Open Font License.

- [ ] **Step 2: Write `public/index.html`**

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Curriculum</title>
  <link rel="preload" href="/fonts/source-sans-3-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/app.js"></script>
</head>
<body>
  <div id="app" class="app"><p class="loading">Loading…</p></div>
</body>
</html>
```

- [ ] **Step 3: Write `public/style.css`**

```css
@font-face {
  font-family: "Source Sans 3";
  src: url("/fonts/source-sans-3-latin-wght-normal.woff2") format("woff2");
  font-weight: 200 900;
  font-style: normal;
  font-display: swap;
}

/* Editorial palette: warm paper, a rust accent, thin rules. Dark mode keeps
   the same roles so every rule below works in both. */
:root {
  color-scheme: light dark;
  --bg: #f5f0e6;
  --surface: #fbf8f1;
  --text: #2b2621;
  --muted: #6b6156;
  --rule: #e2d9c8;
  --accent: #94391e;
  --done: #4a7443;
  --warn: #9a5a08;
  --highlight: #efe6d6;
  --font: "Source Sans 3", system-ui, sans-serif;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1c1915;
    --surface: #24201b;
    --text: #ece4d6;
    --muted: #a99d8d;
    --rule: #3a332b;
    --accent: #e08a63;
    --done: #8fbf7f;
    --warn: #e3a84a;
    --highlight: #2e2822;
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.5 var(--font);
}

a { color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.app { max-width: 1100px; margin: 0 auto; padding: 1.5rem 1.5rem 4rem; }
.loading { color: var(--muted); }

.banner {
  display: flex; align-items: center; gap: 1rem;
  margin-bottom: 1rem; padding: .6rem .9rem;
  border: 1px solid var(--warn); border-radius: 3px; background: var(--highlight);
}
.banner p { margin: 0; flex: 1; }
.banner button { font: inherit; color: var(--accent); background: none; border: 0; cursor: pointer; }

.masthead {
  display: flex; align-items: baseline; justify-content: space-between; gap: 1rem;
  padding-bottom: .75rem; margin-bottom: 1.5rem; border-bottom: 1px solid var(--rule);
}
.masthead h1 { margin: 0; font-size: 1.35rem; font-weight: 700; letter-spacing: -0.01em; }
.overall { margin: 0; color: var(--muted); font-size: .9rem; }

.layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 2rem; align-items: start; }

.sidebar { position: sticky; top: 1.5rem; }
.chapter-list { list-style: none; margin: 0; padding: 0; }
.chapter-link { display: block; padding: .45rem .6rem; border-radius: 3px; color: var(--text); text-decoration: none; }
.chapter-link:hover { background: var(--highlight); }
.chapter-link.current { background: var(--highlight); font-weight: 600; }
.chapter-link-row { display: flex; justify-content: space-between; gap: .5rem; }
.list-heading { margin: 1rem .6rem .3rem; font-size: .75rem; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }

.count, .time { color: var(--muted); font-size: .85rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
.bar { height: 3px; margin-top: .35rem; background: var(--rule); }
.bar-fill { height: 100%; background: var(--done); }
.tag { font-size: .72rem; padding: 0 .45rem; border: 1px dashed var(--muted); border-radius: 99px; color: var(--muted); white-space: nowrap; }

.intro { margin-bottom: 1.5rem; padding-left: 1rem; border-left: 3px solid var(--accent); color: var(--muted); }
.intro p { margin: 0 0 .6rem; }

.chapter-header { display: flex; align-items: baseline; flex-wrap: wrap; gap: .5rem 1rem; }
.chapter-header h2 { margin: 0; font-size: 1.5rem; font-weight: 700; letter-spacing: -0.01em; }
.chapter-meta { margin: 0; color: var(--muted); font-size: .9rem; }
.chapter > .bar { margin: .6rem 0 1.25rem; }
.summary { margin: .3rem 0 .6rem; color: var(--muted); }

.section { margin-bottom: .9rem; padding: .9rem 1rem; background: var(--surface); border: 1px solid var(--rule); border-radius: 3px; }
.section-header { display: flex; align-items: baseline; gap: .6rem; }
.section-header h3 { margin: 0; font-size: 1.05rem; font-weight: 600; }
.section-header .count { margin-left: auto; }
.section-status { width: 1rem; flex: none; color: var(--done); }

.tasks { list-style: none; margin: .4rem 0 0; padding: 0; }
.tasks > li { border-top: 1px solid var(--rule); }
.task { padding: .45rem 0; }
.task-row { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem .55rem; }
.task-title { flex: 1 1 12rem; margin: 0; font-size: 1rem; font-weight: 400; }
.section > .task > .task-row .task-title { font-size: 1.05rem; font-weight: 600; }
.task.done .task-title { color: var(--muted); }
.check { width: 1rem; height: 1rem; margin: 0; flex: none; accent-color: var(--done); }
.toggle { width: 1.2rem; flex: none; padding: 0; font: inherit; color: var(--muted); background: none; border: 0; cursor: pointer; }
.toggle-spacer { width: 1.2rem; flex: none; }
.links { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .35rem; }
.chip { font-size: .8rem; padding: 0 .4rem; border: 1px solid var(--rule); border-radius: 2px; text-decoration: none; white-space: nowrap; }
.chip:hover { border-color: var(--accent); }
.section > .task > .summary { margin-left: 2.75rem; }

.notes { margin: .45rem 0 .2rem 2.75rem; }
.notes p { margin: 0 0 .35rem; }
.label { margin-right: .45rem; font-size: .7rem; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.check-yourself { padding: .4rem .65rem; border-left: 3px solid var(--accent); background: var(--highlight); }

@media (max-width: 700px) {
  .layout { grid-template-columns: 1fr; gap: 1rem; }
  .sidebar { position: static; }
  .links { justify-content: flex-start; }
  .notes, .section > .task > .summary { margin-left: 0; }
}
```

- [ ] **Step 4: Write `public/app.js`**

```js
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
  const id = decodeURIComponent(location.hash.slice(1));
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
    h('a', { href: `#${chapter.id}`, class: current ? 'chapter-link current' : 'chapter-link', 'aria-current': current ? 'page' : undefined },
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
  const domId = path.replaceAll('/', '--');
  const label = h('label', { for: `check-${domId}` }, title);

  return h('div', { class: done ? 'task done' : 'task' },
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data.progress = await res.json();
  } catch {
    if (previous === undefined) delete data.progress.tasks[path];
    else data.progress.tasks[path] = previous;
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
```

- [ ] **Step 5: Type-check**

Run: `npm run typecheck`
Expected: no output. Fix any error `tsc` reports in `app.js` before going on.

- [ ] **Step 6: Check it by hand in a browser**

Run: `npm start`
Then open `http://127.0.0.1:4321`. Work through this list and confirm each point:

1. The page uses Source Sans 3. In DevTools, the Network panel shows the woff2 loaded with a 200, and there are no requests to any other origin.
2. The masthead shows "AI Engineering" and "0 of N tasks · content checked November 2026".
3. The sidebar lists chapters 1–4 numbered, then an "Optional" heading with "Train your own chat model" and "Python fluency".
4. Chapter 1 shows the intro block above its header. The first section, "Karpathy, Deep Dive into LLMs like ChatGPT", shows as a single checkbox. No notes are open yet, because the first unfinished task (that video) has no notes to show.
5. Tick "Karpathy, Deep Dive…" and both microgpt tasks:
   - The counts and progress bars update in the sidebar and the chapter header.
   - `curricula/ai-engineering.progress.json` on disk now has the three entries with `doneAt`.
   - The next unfinished task, "Context windows", now shows its notes open.
6. Close the "Context windows" notes with ▾. They stay closed after ticking another task elsewhere.
7. Click ▸ on "Thinking and effort". Its Read, Skip and Check yourself notes appear.
8. Click "Build your own harness" in the sidebar:
   - The URL hash becomes `#harness` and the page scrolls to the top.
   - Reloading keeps you on that chapter.
   - The optional sections show an "optional" tag and don't count in "x of y sections".
9. Reload the page. All checked state persists.
10. Stop the server with Ctrl-C, then tick a box. The box reverts, and the banner "Couldn't save that change…" appears. Dismiss closes it.
11. Restart the server, untick a task, and confirm the file shows `{ "done": false }` for it.
12. Switch macOS to dark mode. The dark editorial palette applies, and the text stays readable.
13. Narrow the window below about 700px. The sidebar stacks above the chapter, and nothing overflows sideways.
14. Use the keyboard: Tab reaches the checkboxes, toggles and links. Space ticks a checkbox and focus stays on it after the re-render.

Then delete the progress you created while testing, so your real progress starts clean:

```bash
rm curricula/ai-engineering.progress.json
```

- [ ] **Step 7: Commit**

```bash
git status --short   # confirm no *.progress.json is listed
git add public/index.html public/style.css public/app.js public/fonts
git commit -m "Add the checklist page: sidebar, chapters, compact tasks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: README and final verification

**Files:**
- Create: `README.md`
- Modify: `ai-learning/README.md` (add a link to `curriculum/`)

**Interfaces:**
- Consumes: everything above.
- Produces: the documentation someone cloning the repo reads first.

- [ ] **Step 1: Check colour contrast**

The design asks for readable text in both themes. This check isn't committed, so run it from the scratch directory:

```bash
node -e '
const hex = h => [1,3,5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = h => { const [r, g, b] = hex(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const themes = {
  light: { bg: "#f5f0e6", surface: "#fbf8f1", highlight: "#efe6d6", text: "#2b2621", muted: "#6b6156", accent: "#94391e", warn: "#9a5a08" },
  dark: { bg: "#1c1915", surface: "#24201b", highlight: "#2e2822", text: "#ece4d6", muted: "#a99d8d", accent: "#e08a63", warn: "#e3a84a" },
};
let failed = false;
for (const [name, t] of Object.entries(themes))
  for (const fg of ["text", "muted", "accent"])
    for (const bg of ["bg", "surface", "highlight"]) {
      const r = ratio(t[fg], t[bg]);
      if (r < 4.5) { failed = true; console.log(`${name}: ${fg} on ${bg} is below 4.5:1 (${r.toFixed(2)})`); }
    }
console.log(failed ? "Contrast check FAILED" : "All text colours clear 4.5:1 in both themes");
'
```

Expected: `All text colours clear 4.5:1 in both themes`.

If a pair fails, darken the foreground (light theme) or lighten it (dark theme) in **both** `style.css` and the snippet, then rerun. Don't write the ratios into `style.css`; its palette comment already says what the colours are for.

- [ ] **Step 2: Write `README.md`**

````markdown
# Curriculum

A checklist for working through a self-directed curriculum in the browser. Your progress is saved to a JSON file on your own disk, not in the browser.

It ships with **AI Engineering**, a curriculum that covers how models work, building an agent harness by hand, harness engineering, and evals.

## Run it

You need Node 23.6 or newer. There's nothing to install.

```bash
npm start
```

Then open http://127.0.0.1:4321.

## Your progress

Progress is saved to `curricula/ai-engineering.progress.json`. On the first run it's copied from `ai-engineering.progress.example.json`, which is an empty starting point. Git ignores your progress file, so it stays on your machine.

Each change is written to a temporary file that then replaces the real one in a single step, so a crash can't leave a half-written file behind. To start over, delete the progress file.

## Write your own curriculum

A curriculum is a JSON file of chapters, each made of sections, each made of tasks. Use `curricula/ai-engineering.json` as a template, or see the format in [`docs/design.md`](docs/design.md#curriculum-file). Then run:

```bash
node server.ts path/to/your-curriculum.json
```

Its progress file is created next to it. Keep a private curriculum outside this repository and nothing about it gets committed.

- **IDs are permanent.** Progress is recorded against each task's chapter, section and task IDs. You can change titles freely, but if you change an ID, the progress recorded under the old one stops showing. The server warns about progress it can no longer match and keeps it.
- **The server checks the file when it starts.** It lists every problem it finds, such as a duplicate ID, a missing title or a malformed link, and refuses to run until they're fixed.

## Development

```bash
npm install         # dev tools only: typescript and @types/node
npm test            # node:test, no dependencies
npm run typecheck   # tsc over the server, tests and the page's JSDoc
```

Node runs the TypeScript directly by stripping the types, so there's no build step. Only erasable syntax is allowed. [`docs/design.md`](docs/design.md) records how this is built and which alternatives were rejected.

## After the curriculum

To keep up:
- the [Anthropic engineering blog](https://www.anthropic.com/engineering)
- [Simon Willison's blog](https://simonwillison.net/)
- the Latent Space podcast
- the AI Engineer conference talks on YouTube
````

- [ ] **Step 3: Link it from the repository README**

Append this to `ai-learning/README.md`:

```markdown

- [`curriculum/`](curriculum/): a browser checklist for the AI Engineering curriculum, with progress saved to disk.
- [`microgpt/`](microgpt/): Karpathy's microgpt, with experiments.
```

- [ ] **Step 4: Final verification**

```bash
npm test
npm run typecheck
git status --short
```

Expected:
- Every test passes, and `tsc` prints nothing.
- `git status` lists only `README.md` and `../README.md`. There's no `*.progress.json`.
- `microgpt/names.txt` may show as untracked. It belongs to the user, so leave it alone.

Start the server once more and load the page to confirm it still works with a fresh progress file. Then stop the server and delete the progress file it created.

- [ ] **Step 5: Commit**

```bash
git add README.md ../README.md
git commit -m "Document running the checklist and writing a curriculum

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
