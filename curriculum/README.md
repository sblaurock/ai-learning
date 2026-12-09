# Curriculum

A checklist for working through a self-directed curriculum in the browser. Your progress is saved to a JSON file on your own disk, not in the browser.

It ships with the **AI engineering curriculum**, which covers how models work, building an agent harness by hand, harness engineering, and evals.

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
