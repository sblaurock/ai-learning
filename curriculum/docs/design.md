# Curriculum checklist: design record

## What it is

A browser checklist for working through a self-directed curriculum. A
curriculum is a JSON file of chapters, each made of sections, each made of
tasks. Progress is saved to a JSON file on disk by a small local Node server.

The first curriculum is **AI Engineering**: how models work, building an agent
harness by hand, harness engineering, and evals. The engine doesn't know which
curriculum it is running, so the same code can run a private curriculum kept
outside this repository:

```
node server.ts curricula/ai-engineering.json
node server.ts ~/private/some-other-curriculum.json
```

Phase 1 is the checklist. Phase 2 adds a graded quiz at the end of each
chapter. Phase 1 does not build the quiz, but its data model is shaped so the
quiz fits without a migration.

## Goals and non-goals

- **Very simple to run and to read.** No framework, no bundler, no build step,
  no runtime dependencies. Cloning the repo and running `npm start` is the
  whole setup.
- **Progress that survives.** Progress lives in a file on disk, not in browser
  storage, which a cleared cache or a different browser loses.
- **Educational only.** The curriculum is about learning the material. Job
  search, interview preparation and language study are deliberately out of
  scope and belong in separate curricula using the same engine.
- **Laptop first.** Narrow screens get a basic fallback, not a designed
  experience.
- **Single user.** One person, one machine, one server process. No accounts,
  no sync, no concurrency beyond a second browser tab.

## Structure

```
curriculum/
  server.ts            entry point: reads arguments, wires the pieces, listens
  lib/
    curriculum.ts      loads and validates a curriculum file
    progress-store.ts  the progress file: create, read, atomic writes
    app.ts             HTTP routes: static files, the curriculum, progress
  public/
    index.html
    style.css
    app.js             rendering and events; plain JS, type-checked via JSDoc
    model.js           pure progress calculations, shared with the tests
    fonts/             Source Sans 3 (woff2) and its license
  curricula/
    ai-engineering.json                   content
    ai-engineering.progress.example.json  committed starting point
    ai-engineering.progress.json          git-ignored; real progress
  test/                node:test suites
  docs/design.md       this record
```

### Running

`npm start` runs `node server.ts curricula/ai-engineering.json`. Node runs
TypeScript directly by stripping types, so the server needs no compile step;
that requires Node 23.6 or newer (`engines` in `package.json`). Stripping
means only erasable syntax is allowed, so `tsconfig.json` sets
`erasableSyntaxOnly`.

Node strips types without checking them, so `npm run typecheck` runs `tsc
--noEmit` over the server and, through `// @ts-check` and JSDoc, over the
browser code too. `typescript` and `@types/node` are the only dependencies,
and only for development. Without them the types would be decoration.

The server binds to `127.0.0.1` only. It writes files and has no
authentication, so it must not be reachable from the local network.

## Curriculum file

```jsonc
{
  "id": "ai-engineering",
  "title": "AI Engineering",
  "checked": "2026-11",          // when links and facts were last verified
  "intro": "…",                  // shown behind a (?) beside the title
  "chapters": [{
    "id": "models",
    "title": "How models actually work",
    "summary": "…",
    "optional": false,
    "sections": [{
      "id": "settings",
      "title": "The settings you'll actually use",
      "summary": "…",
      "optional": false,
      "tasks": [{
        "id": "prompt-caching",
        "title": "Prompt caching",
        "minutes": 35,
        "links": [{ "label": "Prompt caching", "url": "https://…" }],
        "read": "…",             // optional: which parts to read
        "skip": "…",             // optional: which parts to skip
        "check": "…"             // optional: a self-check question, not graded
      }]
    }]
    // "quiz": { … }             // phase 2; absent in phase 1
  }]
}
```

- **IDs are slugs, unique among their siblings.** A task's full ID is its
  path: `models/settings/prompt-caching`. Progress is keyed by that path.
  Titles can change freely; **IDs must never change once published**, or
  progress recorded against them is orphaned.
- **Only tasks carry time.** Section and chapter estimates are sums computed
  by `model.js`, so they can't disagree with the tasks they summarise.
- **`optional`** exists on chapters and sections. Optional sections are shown
  but don't count toward their chapter being complete. Optional chapters are
  listed after the required ones under their own heading.
- **Validation at startup.** The server refuses to start, naming the problem,
  if the file has a duplicate ID, a missing required field, a non-positive
  `minutes`, or a link that isn't an absolute `http(s)` URL. Links are
  optional, since build tasks often have nothing to read. Hand-written
  curricula are the main source of errors, so they fail loudly and early.

## Progress file

```jsonc
{
  "version": 1,
  "tasks": {
    "models/settings/prompt-caching": { "done": true, "doneAt": "2026-12-08T19:04:00Z" }
  },
  "quizzes": {}                  // phase 2
}
```

- **Missing means not done.** A task only appears once it has been marked
  complete; marking it not complete keeps the entry with `done: false` and
  drops `doneAt`.
- **The example file is the starting point.** On first run, if
  `<name>.progress.json` doesn't exist, the server copies it from
  `<name>.progress.example.json`. Someone cloning the repo starts from the
  example, and their own progress is never committed. The name follows the
  `.env.example` convention: committed example beside a git-ignored real file.
- **Orphaned entries are kept.** If the progress file holds an ID the
  curriculum no longer has, the server logs a warning at startup and leaves
  the entry alone. Deleting it silently would lose progress over a typo in an
  ID.
- **`version`** lets a later format change migrate old files instead of
  misreading them.

## Server API

| Route | Does |
|---|---|
| `GET /` and static paths | Serves `public/` |
| `GET /api/curriculum` | The validated curriculum |
| `GET /api/progress` | The progress file |
| `POST /api/progress/task` | Body `{ id, done }`; sets one task, returns the updated progress |

- **One task per request, not the whole file.** If the page sent the full
  progress back, a stale second tab would overwrite newer changes. Changing
  one task at a time on the server, which holds the current state in memory,
  makes the last click win per task rather than per file.
- **Writes must be `application/json`**, or the server answers `415`. A web
  page on another site can only send that content type after a CORS preflight
  this server never approves, so a malicious page can't mark tasks done through a
  form post.
- **Oversized bodies get a `413`.** The body is capped, since a task update is
  tiny. The server drains the rest of an oversized request instead of
  destroying the connection, so the client receives the `413` rather than a
  reset.
- **The `Host` header must name this server** (`127.0.0.1` or `localhost`, on
  the port it is listening on), or the server answers `421`. Otherwise a page
  on another site could rebind its own hostname to `127.0.0.1`, making its
  requests same-origin and skipping the CORS protection above.
- **Unknown task IDs are rejected** with `400`, so a page running against an
  edited curriculum can't write entries that can never be displayed.
- **Atomic writes.** Each change writes a temporary file in the same
  directory and renames it over the progress file. A rename on the same file
  system replaces the file in one step, so a crash mid-write leaves the old
  file intact rather than a truncated one.

## The page

- **Layout:** a sidebar lists every chapter with a status mark: required
  chapters numbered, optional ones lettered under their own heading and the date the content was last
  checked at the foot. The main pane shows one chapter. The open chapter is in
  the URL hash (`#models`), so a reload keeps the place without storing
  anything. The curriculum's intro sits behind a (?) beside the title, in a
  native popover that opens on hover (or a click, which also pins it open for
  keyboard and touch), so it's at hand without pushing the chapter down.
- **One status mark everywhere:** an empty ring for not started, a ring
  filling like a pie for partly done (sections and chapters), a filled green
  tick for done, and a rust ring with a dot for the next task. The mark is
  decorative; the text beside it says the same for screen readers.
- **Sections** are cards showing their title, summary, a done count and
  computed time. A section with a single task is a card holding that one task,
  titled by the section, not a header over a one-item list.
- **Tasks are one row:** status mark, title, time. The whole row is a button
  that opens the task to its links, its read, skip and check notes, and a
  **Mark as complete** button. A plain checkbox was tried first; it put the
  action ahead of the material, and a row of checkboxes and link chips read as
  clutter. The first unfinished task in the chapter is the next task: it takes
  the rust mark and opens by default, so the next step is always visible.
  Marking it complete folds it away and opens the one after. A done task opens
  to the date it was completed and **Mark as not complete**.
- **Completion:** a section is done when all its tasks are; a chapter is done
  when all its required sections are (and, from phase 2, its quiz is passed).
  Gating is soft: every chapter is always open.
- **Saving is optimistic.** The task updates immediately and the request goes
  in the background. If it fails, the change is undone and a banner says the
  save failed and why that's likely.
- **Look:** an editorial palette (warm paper, rust for what to do next, green
  for what's done, thin rules) with Source Sans 3 throughout, bundled with the
  app so it looks the same everywhere and makes no third-party requests. One
  light theme: the page is used at a desk, and a second theme would double
  every colour decision. Space between elements comes from one scale, and a card's text starts
  at one indent after the status column. A multi-task section's tasks step in
  one level, their marks under the section title, so they read as its parts. Below roughly
  tablet width the sidebar stacks above the chapter.
- **Text is escaped when rendered.** Curriculum text is inserted as text, not
  HTML, so a stray `<` in someone's curriculum can't break the page. Links open
  in a new tab with `rel="noopener"`.

## Phase 2: chapter quizzes

Recorded here because it shaped phase 1. Not built yet.

- Each chapter gets a `quiz` with a pass mark and a pool of questions written
  by a high-effort model. An attempt draws from the pool, so a retake isn't a
  memory test of the previous one.
- Questions are a mix: multiple choice, graded in the browser, and a few free
  response "explain why" questions graded by Claude against a rubric. Without
  an API key, free-response questions fall back to showing the rubric for
  self-grading, so the repo works for anyone who clones it.
- **Every question, and every rubric point, lists the task IDs it covers.** A
  missed question then names exactly what to restudy, and those tasks get a
  **Review** badge in the checklist. They stay complete; the badge is a
  pointer, not a penalty.
- Grading needs the server to call the Claude API, which adds the first
  runtime dependency (`@anthropic-ai/sdk`) and a key in a git-ignored `.env`.
  Phase 1's server is the place that goes.

## Alternatives considered

- **localStorage.** Rejected: lost with browser data, tied to one browser
  profile, invisible on disk.
- **A static page writing through the File System Access API.** No server,
  but Chromium only, a permission prompt every session, and nowhere safe to
  hold an API key for phase 2 grading.
- **Vite + React + a small API.** Familiar, but a framework and a build step
  for one checklist page is the deep stack this project set out to avoid.
- **Parsing the Markdown plan directly.** Rejected: fragile against edits,
  and there is nothing stable to key progress to. A structured file with IDs
  survives re-planning.
- **Committing real progress for display.** Rejected in favour of the example
  file: someone cloning the repo should start clean, and progress stays
  private to the person making it.
- **Sending the whole progress file on each save.** Rejected for the stale-tab
  problem described under the API.
- **One scrolling page, or an overview of chapter cards.** Prototyped
  alongside the sidebar. The sidebar won because overall progress stays
  visible while switching chapters.
- **Showing all task detail at once.** Prototyped. The read and skip notes for
  a whole chapter became a wall of text; the compact view keeps the chapter
  scannable.
- **Iowan Old Style, other serifs, serif headings over a sans body.** Iowan
  is macOS-only and can't be bundled; mixing serif and sans read as
  inconsistent. Source Sans 3 kept the warmth of the editorial palette.
- **Exercises in Python.** Considered so the work would match Python-first AI
  material. Rejected: it would spend the learning budget on the language
  rather than the AI. Exercises use TypeScript; reading Python is enough for
  the Python-first material, and Python fluency is an optional chapter.
