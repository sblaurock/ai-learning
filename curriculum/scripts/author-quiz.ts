// Writes one chapter's quiz pool: a research pass reads the chapter's links,
// then a second pass writes the pool from those notes under a JSON schema.
// The two can't be one request, because web search always cites its sources
// and the API refuses citations together with structured outputs.
import Anthropic from '@anthropic-ai/sdk';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  AUTHOR_MODEL, authorReport, DRAFT_SCHEMA, missingTaskPaths, otherChapterProblems, readQuizFile, researchPrompt,
  saveChapter, toChapterQuiz, usageLine, writePrompt,
  type Draft, type Usage,
} from '../lib/author.ts';
import { CurriculumError, loadCurriculum } from '../lib/curriculum.ts';
import { QuizError, quizFileFor } from '../lib/quiz.ts';
import type { Chapter } from '../public/model.js';

const USAGE = 'Usage: npm run author-quiz -- <chapter-id> [--replace] [--notes <file>]';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };
// Generous: a chapter has a handful of links, plus searches for any it can't read.
const TOOLS = [
  { type: 'web_fetch_20260318' as const, name: 'web_fetch' as const, max_uses: 40 },
  { type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 15 },
];
// Each resume continues the same research turn. A cap stops a turn that never settles.
const MAX_RESUMES = 8;
// Opus 5.5's output ceiling, which it allows only on a streamed request. Both
// calls stream: the SDK refuses long requests that don't, and a stream keeps
// the connection alive through a long silent stretch of thinking.
const MAX_TOKENS = 128_000;

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { replace: { type: 'boolean', default: false }, notes: { type: 'string' } },
    });
  } catch (err) {
    console.error(`${(err as Error).message}\n${USAGE}`);
    process.exit(1);
  }
}
const { values, positionals } = parse();
const [curriculumFile, chapterId] = positionals;
if (!curriculumFile || !chapterId) {
  console.error(USAGE);
  process.exit(1);
}

// Kept outside the try, so that a run that fails after a paid call still reports what it cost.
const usages: Usage[] = [];

/** Keeps something a paid call produced, in a file of its own, and gives its path. */
async function keep(kind: string, extension: string, text: string) {
  const path = join(tmpdir(), `quiz-${kind}-${chapterId}-${Date.now()}.${extension}`);
  await writeFile(path, text);
  return path;
}

async function research(client: Anthropic, chapter: Chapter) {
  console.log(`Researching "${chapter.title}". This reads every link and can take several minutes.`);
  const prompt = researchPrompt(chapter);
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: prompt.user }];
  const parts: string[] = [];
  let container: string | undefined;
  try {
    for (let turn = 0; ; turn++) {
      const stream = client.beta.messages.stream({
        model: AUTHOR_MODEL, max_tokens: MAX_TOKENS, system: prompt.system, messages, tools: TOOLS,
        thinking: { type: 'adaptive' }, output_config: { effort: 'high' }, ...FALLBACK,
        // Each resume resends the whole turn so far, so caching it makes the
        // repeats cheap. Resumes follow at once, well inside the default TTL.
        cache_control: { type: 'ephemeral' },
        // Dynamic filtering runs in a code container, which must carry over when a paused turn resumes.
        ...(container ? { container } : {}),
      });
      stream.on('contentBlock', block => {
        // Dynamic filtering also shows up as code execution blocks, which have no URL or query to show.
        if (block.type === 'server_tool_use' && (block.name === 'web_fetch' || block.name === 'web_search')) {
          const input = block.input as { url?: string; query?: string };
          console.log(`  ${block.name === 'web_search' ? 'search' : 'fetch '} ${input.url ?? input.query ?? ''}`);
        }
      });
      const message = await stream.finalMessage();
      usages.push(message.usage);
      if (message.model !== AUTHOR_MODEL) console.warn(`  (answered by the fallback model ${message.model})`);
      container = message.container?.id ?? container;
      parts.push(...message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])));
      if (message.stop_reason !== 'pause_turn') {
        if (message.stop_reason !== 'end_turn') throw new Error(`research stopped early (${message.stop_reason})`);
        break;
      }
      if (turn >= MAX_RESUMES) throw new Error('research kept pausing; try again');
      // A paused turn resumes from the response sent back unchanged.
      messages.push({ role: 'assistant', content: message.content });
    }
  } finally {
    // Saved however research ended: it is the expensive half of the run, and
    // --notes can write a pool from it without paying for it again.
    if (usages.length > 0) console.log(`Research notes saved to ${await keep('notes', 'md', parts.join('\n\n'))}`);
  }
  return parts.join('\n\n');
}

try {
  const curriculum = await loadCurriculum(curriculumFile);
  const chapter = curriculum.chapters.find(c => c.id === chapterId);
  if (!chapter || chapter.optional) {
    const ids = curriculum.chapters.filter(c => !c.optional).map(c => c.id).join(', ');
    throw new Error(`"${chapterId}" is not a required chapter. Choose one of: ${ids}`);
  }

  // Everything that can fail without the API is checked before the first paid call.
  const quizPath = quizFileFor(curriculumFile);
  const existing = await readQuizFile(quizPath);
  if (existing) {
    const problems = otherChapterProblems(existing, chapterId, curriculum);
    if (problems.length > 0) throw new QuizError(quizPath, problems);
    if (Object.hasOwn(existing.chapters, chapterId) && !values.replace) {
      throw new Error(`${quizPath} already has a pool for "${chapterId}"; pass --replace to overwrite it`);
    }
  }
  const savedNotes = values.notes === undefined ? undefined : await readFile(values.notes, 'utf8');

  const client = new Anthropic();
  let notes: string;
  if (savedNotes === undefined) {
    notes = await research(client, chapter);
    const missing = missingTaskPaths(chapter, notes);
    if (missing.length > 0) {
      throw new Error(`The notes never mention these tasks, so the pool can't cover them. Nothing was written.\n${missing.map(p => `  - ${p}`).join('\n')}`);
    }
  } else {
    notes = savedNotes;
    // Saved notes may have been completed by hand, so a gap is the owner's call.
    const missing = missingTaskPaths(chapter, notes);
    if (missing.length > 0) console.warn(`The notes never mention these tasks:\n${missing.map(p => `  - ${p}`).join('\n')}`);
  }

  console.log('Writing the pool.');
  const write = writePrompt(chapter, notes);
  const message = await client.beta.messages.stream({
    model: AUTHOR_MODEL, max_tokens: MAX_TOKENS, system: write.system, messages: [{ role: 'user', content: write.user }],
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
    ...FALLBACK,
  }).finalMessage();
  usages.push(message.usage);
  const text = message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('');
  let draft: Draft;
  try {
    if (message.stop_reason !== 'end_turn') throw new Error(`writing stopped early (${message.stop_reason})`);
    try {
      draft = JSON.parse(text) as Draft;
    } catch (err) {
      throw new Error(`the pool is not valid JSON (${(err as Error).message})`);
    }
  } catch (err) {
    console.error(`The raw reply is in ${await keep('reply', 'txt', text)}`);
    throw err;
  }

  try {
    await saveChapter(quizPath, curriculum, chapterId, toChapterQuiz(draft), values.replace);
  } catch (err) {
    // The run cost real money, so keep what it produced for a look.
    console.error(`Nothing was written to ${quizPath}. The draft is in ${await keep('draft', 'json', `${JSON.stringify(draft, null, 2)}\n`)}`);
    throw err;
  }
  console.log(`\nWrote "${chapterId}" to ${quizPath}.\n\n${authorReport(draft, chapter, usages)}\n\nReview it with: git diff ${quizPath}`);
} catch (err) {
  console.error(err instanceof CurriculumError || err instanceof QuizError || err instanceof Error ? err.message : err);
  // The report carries the cost on success; a failure reports it here.
  if (usages.length > 0) console.error(usageLine(usages));
  process.exit(1);
}
