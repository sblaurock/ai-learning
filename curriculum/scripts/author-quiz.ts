// Writes one chapter's quiz pool: a research pass reads the chapter's links,
// then a second pass writes the pool from those notes under a JSON schema.
// The two can't be one request, because web search always cites its sources
// and the API refuses citations together with structured outputs.
import Anthropic from '@anthropic-ai/sdk';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  AUTHOR_MODEL, authorReport, DRAFT_SCHEMA, readQuizFile, researchPrompt, saveChapter, toChapterQuiz, writePrompt,
  type Draft, type Usage,
} from '../lib/author.ts';
import { CurriculumError, loadCurriculum } from '../lib/curriculum.ts';
import { QuizError, quizFileFor } from '../lib/quiz.ts';

const USAGE = 'Usage: npm run author-quiz -- <chapter-id> [--replace]';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };
// Generous: a chapter has a handful of links, plus searches for any it can't read.
const TOOLS = [
  { type: 'web_fetch_20260318' as const, name: 'web_fetch' as const, max_uses: 40 },
  { type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 15 },
];
// Each resume continues the same research turn. A cap stops a turn that never settles.
const MAX_RESUMES = 8;

const { values, positionals } = parseArgs({ allowPositionals: true, options: { replace: { type: 'boolean', default: false } } });
const [curriculumFile, chapterId] = positionals;
if (!curriculumFile || !chapterId) {
  console.error(USAGE);
  process.exit(1);
}

try {
  const curriculum = await loadCurriculum(curriculumFile);
  const chapter = curriculum.chapters.find(c => c.id === chapterId);
  if (!chapter || chapter.optional) {
    const ids = curriculum.chapters.filter(c => !c.optional).map(c => c.id).join(', ');
    throw new Error(`"${chapterId}" is not a required chapter. Choose one of: ${ids}`);
  }
  const quizPath = quizFileFor(curriculumFile);
  // Checked before spending anything.
  if ((await readQuizFile(quizPath))?.chapters[chapterId] && !values.replace) {
    throw new Error(`${quizPath} already has a pool for "${chapterId}"; pass --replace to overwrite it`);
  }

  const client = new Anthropic();
  const usages: Usage[] = [];

  console.log(`Researching "${chapter.title}". This reads every link and can take several minutes.`);
  const research = researchPrompt(chapter);
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: research.user }];
  const notes: string[] = [];
  let container: string | undefined;
  for (let turn = 0; ; turn++) {
    const stream = client.beta.messages.stream({
      model: AUTHOR_MODEL, max_tokens: 64000, system: research.system, messages, tools: TOOLS,
      thinking: { type: 'adaptive' }, output_config: { effort: 'high' }, ...FALLBACK,
      // Dynamic filtering runs in a code container, which must carry over when a paused turn resumes.
      ...(container ? { container } : {}),
    });
    stream.on('contentBlock', block => {
      if (block.type === 'server_tool_use') {
        const input = block.input as { url?: string; query?: string };
        console.log(`  ${block.name === 'web_search' ? 'search' : 'fetch '} ${input.url ?? input.query ?? ''}`);
      }
    });
    const message = await stream.finalMessage();
    usages.push(message.usage);
    if (message.model !== AUTHOR_MODEL) console.warn(`  (answered by the fallback model ${message.model})`);
    container = message.container?.id ?? container;
    notes.push(...message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])));
    if (message.stop_reason !== 'pause_turn') {
      if (message.stop_reason !== 'end_turn') throw new Error(`research stopped early (${message.stop_reason})`);
      break;
    }
    if (turn >= MAX_RESUMES) throw new Error('research kept pausing; try again');
    // A paused turn resumes from the response sent back unchanged.
    messages.push({ role: 'assistant', content: message.content });
  }

  console.log('Writing the pool.');
  const write = writePrompt(chapter, notes.join('\n\n'));
  const message = await client.beta.messages.stream({
    model: AUTHOR_MODEL, max_tokens: 64000, system: write.system, messages: [{ role: 'user', content: write.user }],
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
    ...FALLBACK,
  }).finalMessage();
  usages.push(message.usage);
  if (message.stop_reason !== 'end_turn') throw new Error(`writing stopped early (${message.stop_reason})`);
  const draft = JSON.parse(message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')) as Draft;

  try {
    await saveChapter(quizPath, curriculum, chapterId, toChapterQuiz(draft), values.replace);
  } catch (err) {
    // The run cost real money, so keep what it produced for a look.
    const kept = join(tmpdir(), `quiz-draft-${chapterId}-${Date.now()}.json`);
    await writeFile(kept, `${JSON.stringify(draft, null, 2)}\n`);
    console.error(`Nothing was written to ${quizPath}. The draft is in ${kept}.`);
    throw err;
  }
  console.log(`\nWrote "${chapterId}" to ${quizPath}.\n\n${authorReport(draft, chapter, usages)}\n\nReview it with: git diff ${quizPath}`);
} catch (err) {
  console.error(err instanceof CurriculumError || err instanceof QuizError || err instanceof Error ? err.message : err);
  process.exit(1);
}
