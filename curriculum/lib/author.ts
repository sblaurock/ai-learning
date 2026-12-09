import { readFile, writeFile } from 'node:fs/promises';
import {
  questionCovers, requiredSections, taskPath,
  type Chapter, type ChapterQuiz, type Curriculum, type Question, type QuizFile,
} from '../public/model.js';
import { QuizError, quizProblems } from './quiz.ts';

// The pool is written once and reviewed by hand, so it gets the strongest
// model. Its cost is paid once per chapter, not per student.
export const AUTHOR_MODEL = 'claude-opus-5-5';

/** The chapter as the model sees it: required sections only, since only they are quizzed. */
export function chapterMaterial(chapter: Chapter): string {
  const lines = [`# ${chapter.title}`];
  if (chapter.summary) lines.push('', chapter.summary);
  for (const section of requiredSections(chapter)) {
    lines.push('', `## ${section.title}`);
    if (section.summary) lines.push(section.summary);
    for (const task of section.tasks) {
      lines.push('', `### ${task.title}`, `Task path: ${taskPath(chapter, section, task)} · about ${task.minutes} minutes`);
      for (const link of task.links ?? []) lines.push(`- ${link.label}: ${link.url}`);
      if (task.read) lines.push(`Read: ${task.read}`);
      if (task.skip) lines.push(`Skip: ${task.skip}`);
      if (task.check) lines.push(`Check yourself: ${task.check}`);
    }
  }
  return lines.join('\n');
}

const RESEARCH_SYSTEM = `You are preparing to write the end-of-chapter quiz for a self-study curriculum for software engineers moving into AI engineering. In this step you read the chapter's material and take notes. A later step writes the quiz from your notes alone, without these tools, so the notes must hold everything the quiz could ask about.

- Fetch every link in the chapter. Each task's Read and Skip notes say which parts of a source are assigned. Note only the assigned parts.
- If a link can't be read (a video, a page that needs JavaScript, a paywall), use web search to find a transcript, the author's own write-up, or a faithful summary of that same material, and say what you used. Search only to read the assigned material, never to add topics it doesn't cover.
- Write notes per task, headed by its task path. Cover the main ideas, the claims and figures the source states, the reasoning behind them, worked examples, trade-offs and pitfalls. Quote short phrases where the exact wording matters.
- End with a list of every link and its status: read directly, read indirectly (and through what), or unreadable.
- Read everything first. Then write all the notes in one final message after your last tool call, not between tool calls.`;

const WRITE_SYSTEM = `You write the end-of-chapter quiz pool for a self-study curriculum. The student is a working software engineer learning to build products on LLMs. The quiz checks that they understood the chapter well enough to apply it at work. It is not a trivia test.

Ground every question, correct answer, explanation and rubric point in the research notes. Don't test anything the notes don't support. For each question, set source to the URL or task path it rests on, and set indirect to true when that material was only read indirectly, for example through a summary of a video.

Test understanding and application: what would happen, which approach fits a situation, why something is done, what goes wrong. Avoid questions answered by recalling a name, number or date.

Multiple choice: 3 to 5 options with one clearly best answer. Wrong options should tempt someone who skimmed, by reflecting real misconceptions, never by being silly. Vary where the correct answer sits. The explanation teaches: why the answer is right and why the tempting wrong options are wrong. Leave rubric empty and modelAnswer blank.

Written (free) questions: one to three per chapter, for ideas that need explaining in the student's own words. Each rubric point is one independent, checkable idea that a good answer contains, with its own covers. The model answer is a strong answer of a few sentences that meets every point. Leave options empty, answer 0, explanation and covers blank or empty.

covers lists the task paths from the chapter outline that a question or rubric point rests on. Use only those paths. Every section in the outline needs at least one question.

ids are short lowercase slugs naming the idea, like "cache-breakers". They are permanent, so make them descriptive.

Write a pool about two to three times the size of one attempt, so retakes see fresh questions. Set draw to the number of multiple-choice and written questions per attempt that suits this chapter's length and depth: a long, dense chapter gets more. An attempt must be able to include a question for every section.

In sources, list each link from the outline with its status from the notes: read, indirect or unreadable, and a short note.`;

/**
 * The chapter's required task paths that the notes never mention. The notes
 * are kept from text blocks only: Opus 5.5 returns longer passages written
 * between tool calls as progress thinking, whose text is empty under the
 * default display, so notes taken mid-research can vanish without an error.
 */
export function missingTaskPaths(chapter: Chapter, notes: string): string[] {
  const paths = requiredSections(chapter).flatMap(s => s.tasks.map(t => taskPath(chapter, s, t)));
  // Bounded so that a longer path sharing the prefix doesn't count. Paths are
  // slugs joined by slashes, so they hold nothing a pattern would read as syntax.
  return paths.filter(path => !new RegExp(`(?<![\\w/-])${path}(?![\\w/-])`).test(notes));
}

export function researchPrompt(chapter: Chapter) {
  // Web fetch only follows URLs that appear in a user message or an earlier
  // tool result, so the links must travel in the user turn.
  return {
    system: RESEARCH_SYSTEM,
    user: `<chapter>\n${chapterMaterial(chapter)}\n</chapter>\n\nRead the material for every task above and write your notes.`,
  };
}

export function writePrompt(chapter: Chapter, notes: string) {
  return {
    system: WRITE_SYSTEM,
    user: `<chapter>\n${chapterMaterial(chapter)}\n</chapter>\n\n<research_notes>\n${notes}\n</research_notes>\n\nWrite the quiz pool for this chapter.`,
  };
}

export type DraftQuestion = {
  id: string; type: string; prompt: string;
  options: string[]; answer: number; explanation: string; covers: string[];
  rubric: { point: string; covers: string[] }[]; modelAnswer: string;
  source: string; indirect: boolean;
};
export type Draft = {
  draw: { choice: number; free: number };
  questions: DraftQuestion[];
  sources: { url: string; status: string; note: string }[];
};

// Structured outputs can't express "one of two shapes" cheaply, so every
// question carries both types' fields and toChapterQuiz keeps the right ones.
// Everything is required, which keeps the grammar small.
const covers = { type: 'array', items: { type: 'string' } };
export const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    draw: {
      type: 'object',
      properties: { choice: { type: 'integer' }, free: { type: 'integer' } },
      required: ['choice', 'free'], additionalProperties: false,
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' }, type: { type: 'string', enum: ['choice', 'free'] }, prompt: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' },
          explanation: { type: 'string' }, covers,
          rubric: {
            type: 'array',
            items: { type: 'object', properties: { point: { type: 'string' }, covers }, required: ['point', 'covers'], additionalProperties: false },
          },
          modelAnswer: { type: 'string' }, source: { type: 'string' }, indirect: { type: 'boolean' },
        },
        required: ['id', 'type', 'prompt', 'options', 'answer', 'explanation', 'covers', 'rubric', 'modelAnswer', 'source', 'indirect'],
        additionalProperties: false,
      },
    },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        properties: { url: { type: 'string' }, status: { type: 'string', enum: ['read', 'indirect', 'unreadable'] }, note: { type: 'string' } },
        required: ['url', 'status', 'note'], additionalProperties: false,
      },
    },
  },
  required: ['draw', 'questions', 'sources'],
  additionalProperties: false,
};

export function toChapterQuiz(draft: Draft): ChapterQuiz {
  return {
    draw: { choice: draft.draw.choice, free: draft.draw.free },
    // Structured outputs don't guarantee an enum's capitalisation.
    questions: draft.questions.map((q): Question => (q.type.toLowerCase() === 'free'
      ? { id: q.id, type: 'free', prompt: q.prompt, rubric: q.rubric.map(p => ({ point: p.point, covers: p.covers })), modelAnswer: q.modelAnswer }
      : { id: q.id, type: 'choice', prompt: q.prompt, options: q.options, answer: q.answer, explanation: q.explanation, covers: q.covers })),
  };
}

/** The quiz file as it is on disk, unvalidated, or null if there isn't one yet. */
export async function readQuizFile(path: string): Promise<QuizFile | null> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(text) as QuizFile;
  } catch (err) {
    throw new QuizError(path, [`invalid JSON: ${(err as Error).message}`]);
  }
}

/**
 * Problems in every chapter but the one about to be written. saveChapter
 * validates the whole file, so a fault elsewhere would otherwise surface only
 * after the paid calls.
 */
export function otherChapterProblems(file: unknown, chapterId: string, curriculum: Curriculum): string[] {
  const chapters = (file as { chapters?: unknown } | null)?.chapters;
  if (Array.isArray(file) || typeof chapters !== 'object' || chapters === null || Array.isArray(chapters)) {
    return quizProblems(file, curriculum);
  }
  const rest = Object.fromEntries(Object.entries(chapters).filter(([id]) => id !== chapterId));
  return quizProblems({ ...(file as object), chapters: rest }, curriculum);
}

export function mergeChapter(file: QuizFile | null, chapterId: string, quiz: ChapterQuiz, replace: boolean): QuizFile {
  // Question IDs are permanent once students have attempts against them, so
  // replacing a reviewed pool is a deliberate act.
  if (file && Object.hasOwn(file.chapters, chapterId) && !replace) {
    throw new Error(`the quiz file already has a pool for "${chapterId}"; pass --replace to overwrite it`);
  }
  return { version: 1, chapters: { ...file?.chapters, [chapterId]: quiz } };
}

/** Merges the chapter in and writes the file, but only if the whole file is then valid. */
export async function saveChapter(path: string, curriculum: Curriculum, chapterId: string, quiz: ChapterQuiz, replace: boolean) {
  const merged = mergeChapter(await readQuizFile(path), chapterId, quiz, replace);
  const problems = quizProblems(merged, curriculum);
  if (problems.length > 0) throw new QuizError(path, problems);
  await writeFile(path, `${JSON.stringify(merged, null, 2)}\n`);
  return merged;
}

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null; web_fetch_requests?: number | null } | null;
};

// Claude Opus 5.5 list prices in dollars per million tokens, and per web
// search, from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 2026-12-09). Web fetch costs only the tokens it brings in. The
// cache write price is the one for the default five-minute TTL, which the
// research pass keeps; a longer TTL would cost more to write.
const PRICES = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2, perSearch: 0.01 };

/** tokensIn is the uncached input. The cache's share is counted apart, so a run shows whether caching worked. */
export function estimateCost(usages: Usage[]) {
  let tokensIn = 0, cacheWrite = 0, cacheRead = 0, tokensOut = 0, searches = 0, fetches = 0, dollars = 0;
  for (const u of usages) {
    const write = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0;
    tokensIn += u.input_tokens;
    cacheWrite += write;
    cacheRead += read;
    tokensOut += u.output_tokens;
    searches += u.server_tool_use?.web_search_requests ?? 0;
    fetches += u.server_tool_use?.web_fetch_requests ?? 0;
    dollars += (u.input_tokens * PRICES.input + write * PRICES.cacheWrite + read * PRICES.cacheRead + u.output_tokens * PRICES.output) / 1_000_000;
  }
  dollars += searches * PRICES.perSearch;
  return { tokensIn, cacheWrite, cacheRead, tokensOut, searches, fetches, dollars };
}

export function usageLine(usages: Usage[]): string {
  const cost = estimateCost(usages);
  return `Usage: ${cost.tokensIn} input tokens, ${cost.cacheWrite} written to the cache, ${cost.cacheRead} read from the cache, `
    + `${cost.tokensOut} output tokens, ${cost.searches} searches, ${cost.fetches} fetches. About $${cost.dollars.toFixed(2)} at Opus 5.5 list prices.`;
}

export function authorReport(draft: Draft, chapter: Chapter, usages: Usage[]): string {
  const quiz = toChapterQuiz(draft);
  const choice = quiz.questions.filter(q => q.type === 'choice').length;
  const lines = [
    `${quiz.questions.length} questions (${choice} multiple choice, ${quiz.questions.length - choice} written). Each attempt draws ${quiz.draw.choice} + ${quiz.draw.free}.`,
    '',
    'Questions per section:',
  ];
  for (const section of requiredSections(chapter)) {
    const prefix = `${chapter.id}/${section.id}/`;
    lines.push(`  ${section.title}: ${quiz.questions.filter(q => questionCovers(q).some(p => p.startsWith(prefix))).length}`);
  }
  const indirect = draft.questions.filter(q => q.indirect);
  lines.push('', indirect.length > 0 ? 'Grounded only indirectly, so check these closely:' : 'Every question rests on material read directly.');
  for (const q of indirect) lines.push(`  - ${q.id}: ${q.source}`);
  const unread = draft.sources.filter(s => s.status.toLowerCase() !== 'read');
  if (unread.length > 0) {
    lines.push('', 'Links not read directly:');
    for (const s of unread) lines.push(`  - ${s.url} (${s.status.toLowerCase()}): ${s.note}`);
  }
  if (usages.length > 0) lines.push('', usageLine(usages));
  return lines.join('\n');
}
