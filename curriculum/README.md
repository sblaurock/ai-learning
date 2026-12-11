# Curriculum

A local browser checklist for working through a self-paced curriculum. Progress is saved to a JSON file on disk.

Ships with the **AI engineering curriculum**: how models work, building an agent harness, harness engineering, and evals.

## Usage

Requires Node 23.6+. No dependencies.

```bash
npm start
```

Open http://127.0.0.1:4321.

Progress is written to `curricula/ai-engineering.progress.json` (git-ignored), created from the `.example.json` file on first run. Delete it to start over.

## Quizzes

Each required chapter ends with a quiz: mostly multiple choice, plus a few written answers. 80% passes, and a chapter is complete once its sections are done and its quiz is passed. Anything you miss marks its tasks for review until you pass.

Written answers are self-graded: you tick the points your answer made, checking it against a model answer.

A curriculum's question pools sit beside it as `<name>.quiz.json`, e.g. `curricula/ai-engineering.quiz.json`. In Claude Code, run `/author-quiz <chapter-id>` to write one from the chapter's links (add `--replace` to rewrite an existing pool).

Check pools with `npm run check-quiz`, or `npm run check-quiz -- path/to/curriculum.json` for your own, and review new ones with `git diff`.

## Your own curriculum

```bash
node server.ts path/to/curriculum.json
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
- Quizzes are optional: add `path/to/curriculum.quiz.json` beside it.

## Development

```bash
npm install        # typescript and @types/node only
npm test
npm run typecheck
```

Node runs the TypeScript directly (type stripping), so there's no build step.
