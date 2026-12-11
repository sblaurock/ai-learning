---
name: author-quiz
description: Write or rewrite one chapter's quiz pool in the curriculum's quiz file, from the material the chapter's own links recommend.
argument-hint: <chapter-id> [--replace] [curriculum.json]
disable-model-invocation: true
---

Write the quiz pool for one chapter of the curriculum app in `curriculum/`.

File paths below are relative to the repository root, the directory that holds `.claude/`.

Arguments: `$ARGUMENTS`

The student is a working software engineer learning to build products on LLMs. The quiz checks that they understood the chapter well enough to apply it at work. It is not a trivia test.

## 1. Arguments

Take the chapter id, an optional `--replace`, and an optional curriculum path, relative to `curriculum/` (default `curricula/ai-engineering.json`). Use that same path with `npm run check-quiz` in step 5.

- Stop if the chapter doesn't exist or is optional. Name the required chapter ids.
- The quiz file is `<curriculum name>.quiz.json` beside the curriculum. If it already has a pool for the chapter and `--replace` wasn't given, stop and say so. Question ids are permanent once students have attempts against them. When replacing, keep an existing id only for a question that tests the same idea; never reuse an id for a different question.

## 2. Read

- The curriculum file (read it as `curriculum/<path>`), and the quiz file if it exists.
- The format's source of truth: the `ChapterQuiz` and `Question` typedefs in `curriculum/public/model.js`, and the rules in `curriculum/lib/quiz.ts` (`quizProblems`). Don't restate the format elsewhere.
- Existing pools in the file, for house style.

List the chapter's required sections (`requiredSections` in `model.js`) and every task in them with its task path, `<chapter>/<section>/<task>`. Only required sections are quizzed, so everything below concerns those tasks alone.

Use each task's `check` ("check yourself") text and the chapter and section summaries to judge what the chapter wants the student to take away.

## 3. Research

Read the material before writing anything.

- Fetch every link of every task in the required sections listed in step 2 with WebFetch. Skip optional sections. A task's `read` and `skip` notes say which parts of a source are assigned; use only those parts.
- If a link can't be read (a video, a page that needs JavaScript, a paywall), use WebSearch to find a transcript, the author's own write-up or a faithful summary of that same material. Note what you used. Search only to read the assigned material or to settle what a link means, never to add topics it doesn't cover.
- Keep notes per task path: the main ideas, the claims and figures the source states, the reasoning behind them, worked examples, trade-offs and pitfalls. Quote short phrases where the exact wording matters.
- Track each of those links as read directly, read indirectly (and through what), or unreadable.
- For a large chapter you may give each section's reading to a subagent that returns notes in this shape.

Before writing, check that every required task path has notes. For any that doesn't, go back and read it, or report it as unreadable.

Grounding rule: every question, correct answer, explanation and rubric point must rest on these notes. Don't test anything the recommended material doesn't support, even if you know it to be true.

## 4. Write the pool

Test understanding and application: what would happen, which approach fits a situation, why something is done, what goes wrong. Avoid questions answered by recalling a name, number or date.

- Multiple choice: 3 to 5 options with one clearly best answer. Wrong options should tempt someone who skimmed, by reflecting real misconceptions, never by being silly. Options are shown in a random order, so an explanation must never refer to an option by position or letter ("the last option", "B"); refer to it by its content. Options must be parallel in length, detail and form: the correct one must not stand out by being longer, more specific, more hedged or more complete. Write each distractor as fully as the answer, a specific, plausible claim with its own reasoning, and don't trim the right answer down to match. The explanation teaches: why the answer is right and why the tempting wrong options are wrong.
- Written: one to three per chapter, for ideas that need explaining in the student's own words. Each rubric point is one independent, checkable idea that a good answer contains, with its own `covers`. The model answer is a strong answer of a few sentences that meets every point.
- `covers` names task paths in required sections only. Every required section needs at least one question, and a draw must be able to include one for every section.
- Ids are short lowercase slugs naming the idea, like `cache-breakers`. Make them descriptive; they are permanent.
- Write a pool two to three times the size of one attempt, so retakes see fresh questions. Set `draw` to the numbers of choice and written questions per attempt that suit the chapter's length and depth: a long, dense chapter gets more.

Merge the chapter into the quiz file (create it with `"version": 1` if absent). Keep other chapters untouched, the file's existing key order and 2-space indentation, and a trailing newline.

## 5. Check

Run `npm run check-quiz` from `curriculum/`, adding `-- <curriculum path>` when the curriculum isn't the default. Fix every problem it lists and re-run until it is clean. Treat its warnings as problems too: if it says the answer is the longest option in too many questions, rewrite the options so they are parallel (step 4) rather than ignoring it.

The draw-coverage check picks sections greedily in pool order. If it fails while the questions do cover every section, reorder the pool or add a question that covers several sections.

## 6. Report

Don't save this in the quiz file. Report in chat:

- Each question id with the source URL(s) it rests on.
- Questions that are indirect, where the answer is inferred rather than stated, or rests on a link read only indirectly.
- Links in the required sections that couldn't be read, and what stood in for them.
- A reminder to review the pool with `git diff` before committing.
