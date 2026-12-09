# Curriculum

A local browser checklist for working through a self-paced curriculum. Progress is saved to a JSON file on disk.

Ships with the **AI engineering curriculum**: how models work, building an agent harness, harness engineering, and evals.

## Usage

Requires Node 23.6+.

```bash
npm install
npm start
```

Open http://127.0.0.1:4321.

Progress is written to `curricula/ai-engineering.progress.json` (git-ignored), created from the `.example.json` file on first run. Delete it to start over.

## Quizzes

Each required chapter ends with a quiz: mostly multiple choice, plus a few written answers. 80% passes, and a chapter is complete once its sections are done and its quiz is passed. Anything you miss marks its tasks for review until you pass.

Put `ANTHROPIC_API_KEY=…` in `curriculum/.env` (git-ignored) and Claude grades written answers; without it you grade them yourself against a checklist.

Question pools live in `curricula/<name>.quiz.json`. To write a chapter's pool, Claude reads the chapter's links and drafts the questions; review the result with `git diff` before committing. This makes paid API calls, and prints their cost.

```bash
npm run author-quiz -- models                       # --replace to overwrite an existing pool
npm run author-quiz -- models --notes <notes-file>  # write from the notes a run saved
```

## Your own curriculum

```bash
node --env-file-if-exists=.env server.ts path/to/curriculum.json
```

```jsonc
{
  "id": "my-curriculum",
  "title": "My curriculum",
  "intro": "Shown behind the (?) beside the title.",     // optional
  "chapters": [{
    "id": "basics", "title": "Basics", "summary": "…", "optional": false,
    "sections": [{
      "id": "first-steps", "title": "First steps", "summary": "…", "optional": false,
      "tasks": [{
        "id": "read", "title": "Read the intro", "minutes": 30,
        "links": [{ "label": "Intro", "url": "https://…" }],  // optional
        "read": "…", "skip": "…", "check": "…"                 // optional notes
      }]
    }]
  }]
}
```

- Progress is keyed by `chapter/section/task` IDs. Titles can change; IDs can't without orphaning progress.
- Optional chapters and sections don't count toward completion.
- The server validates the file on start and lists every problem.

## Development

```bash
npm install
npm test
npm run typecheck
```

Node runs the TypeScript directly (type stripping), so there's no build step.
