import { readFile } from 'node:fs/promises';
import {
  coveringPicks, questionCovers, requiredSections, taskPath,
  type Chapter, type ChapterQuiz, type Curriculum, type QuizFile,
} from '../public/model.js';
import { SLUG } from './curriculum.ts';

// Like the curriculum, a quiz file is checked in full at startup and every
// problem is listed, so a generated or hand-edited pool is fixed in one pass.
export class QuizError extends Error {
  problems: string[];

  constructor(file: string, problems: string[]) {
    super(`${file} is not a valid quiz file:\n${problems.map(p => `  - ${p}`).join('\n')}`);
    this.name = 'QuizError';
    this.problems = problems;
  }
}

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === 'string' && value.trim() !== '';
const isWhole = (value: unknown, min: number) => typeof value === 'number' && Number.isInteger(value) && value >= min;

export function quizFileFor(curriculumFile: string) {
  return `${curriculumFile.replace(/\.json$/, '')}.quiz.json`;
}

export function quizProblems(data: unknown, curriculum: Curriculum): string[] {
  if (!isObj(data)) return ['quiz file: the file must contain a JSON object'];
  const problems: string[] = [];
  if (data.version !== 1) problems.push('quiz file: version must be 1');
  if (!isObj(data.chapters)) return [...problems, 'quiz file: chapters must be an object'];
  for (const [chapterId, entry] of Object.entries(data.chapters)) {
    const at = `chapters.${chapterId}`;
    const chapter = curriculum.chapters.find(c => c.id === chapterId);
    if (!chapter) problems.push(`${at}: no chapter has this id`);
    else if (chapter.optional) problems.push(`${at}: only required chapters have quizzes`);
    else if (!isObj(entry)) problems.push(`${at}: must be an object`);
    else problems.push(...chapterProblems(entry, chapter, at));
  }
  return problems;
}

function chapterProblems(entry: Obj, chapter: Chapter, at: string): string[] {
  const problems: string[] = [];
  const report = (where: string, message: string) => problems.push(`${where}: ${message}`);
  // Optional sections never hold a chapter back, so the quiz doesn't test them.
  const paths = new Set(requiredSections(chapter).flatMap(s => s.tasks.map(t => taskPath(chapter, s, t))));
  const checkCovers = (value: unknown, where: string) => {
    if (!Array.isArray(value) || value.length === 0) return report(where, 'covers must be a non-empty array of task paths');
    for (const path of value) {
      if (typeof path !== 'string' || !paths.has(path)) {
        report(where, `covers "${String(path)}", which is not a task in a required section of this chapter`);
      }
    }
  };

  const questions = Array.isArray(entry.questions) ? entry.questions : [];
  if (questions.length === 0) report(at, 'questions must be a non-empty array');
  const ids = new Set<string>();
  const counts = { choice: 0, free: 0 };
  questions.forEach((q: unknown, i) => {
    const qAt = isObj(q) && typeof q.id === 'string' ? `${at} > questions[${i}] (${q.id})` : `${at} > questions[${i}]`;
    if (!isObj(q)) return report(qAt, 'must be an object');
    // IDs are permanent: attempt history refers to them.
    if (typeof q.id !== 'string' || !SLUG.test(q.id)) report(qAt, 'id must be a lowercase slug like "cache-breakers"');
    else if (ids.has(q.id)) report(qAt, `duplicate id "${q.id}"`);
    else ids.add(q.id);
    if (!isText(q.prompt)) report(qAt, 'prompt must be a non-empty string');
    if (q.type === 'choice') {
      counts.choice++;
      const options = q.options;
      if (!Array.isArray(options) || options.length < 2 || options.length > 6 || !options.every(isText)) {
        report(qAt, 'options must be 2 to 6 non-empty strings');
      } else if (!isWhole(q.answer, 0) || (q.answer as number) >= options.length) {
        report(qAt, 'answer must be the index of one of the options');
      }
      if (!isText(q.explanation)) report(qAt, 'explanation must be a non-empty string');
      checkCovers(q.covers, qAt);
    } else if (q.type === 'free') {
      counts.free++;
      if (!isText(q.modelAnswer)) report(qAt, 'modelAnswer must be a non-empty string');
      const rubric = q.rubric;
      if (!Array.isArray(rubric) || rubric.length < 1 || rubric.length > 6) return report(qAt, 'rubric must have 1 to 6 points');
      rubric.forEach((point: unknown, pi) => {
        const pAt = `${qAt} > rubric[${pi}]`;
        if (!isObj(point)) return report(pAt, 'must be an object');
        if (!isText(point.point)) report(pAt, 'point must be a non-empty string');
        checkCovers(point.covers, pAt);
      });
    } else {
      report(qAt, 'type must be "choice" or "free"');
    }
  });

  const draw = entry.draw;
  if (!isObj(draw) || !isWhole(draw.choice, 1) || !isWhole(draw.free, 0)) {
    report(at, 'draw must be { "choice": a whole number of at least 1, "free": a whole number }');
    return problems;
  }
  if ((draw.choice as number) > counts.choice) report(at, `draw.choice is ${draw.choice} but there are only ${counts.choice} choice questions`);
  if ((draw.free as number) > counts.free) report(at, `draw.free is ${draw.free} but there are only ${counts.free} free questions`);
  // The coverage checks read the questions, so they only run on a well-formed pool.
  if (problems.length > 0) return problems;

  const quiz = entry as unknown as ChapterQuiz;
  const covered = new Set(quiz.questions.flatMap(questionCovers).map(path => path.split('/').slice(0, 2).join('/')));
  for (const section of requiredSections(chapter)) {
    if (!covered.has(`${chapter.id}/${section.id}`)) report(at, `no question covers the required section "${section.id}"`);
  }
  // drawAttempt falls back to the pool's own order when its preferred order
  // can't cover every section, so that order must be able to.
  if (problems.length === 0 && !coveringPicks(quiz.questions, chapter, quiz.draw)) {
    report(at, 'the draw sizes are too small to give every required section a question; raise them, or add questions that cover several sections');
  }
  return problems;
}

// Students learn to pick the longest option, so a pool where the answer is
// often the longest can be passed without reading it. A fair pool with several
// options per question only rarely has the longest one right.
const LONGEST_ANSWER_ONE_IN = 3;

/** How many choice questions have a correct option strictly longer than every other, out of all choice questions. */
export function longestAnswerCount(quiz: ChapterQuiz) {
  let longest = 0, total = 0;
  for (const q of quiz.questions) {
    if (q.type !== 'choice') continue;
    total++;
    const lengths = q.options.map(o => o.length);
    const answer = lengths[q.answer];
    if (lengths.every((n, i) => i === q.answer || n < answer)) longest++;
  }
  return { longest, total };
}

// Options are shown in a random order, so an explanation that points at one
// by position ("the last option", "B") points at the wrong one. The letter form
// is case-sensitive so prose like "option a student..." isn't flagged.
const POSITION_WORDS = /\b(?:first|second|third|fourth|fifth|last) option\b/i;
const POSITION_LETTER = /\b[Oo]ption [A-F]\b/;

export function quizWarnings(quiz: ChapterQuiz): string[] {
  const warnings: string[] = [];
  const { longest, total } = longestAnswerCount(quiz);
  if (longest * LONGEST_ANSWER_ONE_IN > total) warnings.push(`the answer is the longest option in ${longest} of ${total} choice questions`);
  const positional = quiz.questions
    .filter(q => q.type === 'choice' && (POSITION_WORDS.test(q.explanation) || POSITION_LETTER.test(q.explanation)))
    .map(q => q.id);
  if (positional.length > 0) warnings.push(`explanations refer to an option by position, but options are shuffled: ${positional.join(', ')}`);
  return warnings;
}

export function validateQuizFile(data: unknown, curriculum: Curriculum, file = 'quiz file'): QuizFile {
  const problems = quizProblems(data, curriculum);
  if (problems.length > 0) throw new QuizError(file, problems);
  return data as QuizFile;
}

/** The curriculum's quiz file, or null when it has none: quizzes are optional. */
export async function loadQuizFile(curriculumFile: string, curriculum: Curriculum): Promise<QuizFile | null> {
  const file = quizFileFor(curriculumFile);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new QuizError(file, [`can't read the file: ${(err as Error).message}`]);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new QuizError(file, [`invalid JSON: ${(err as Error).message}`]);
  }
  return validateQuizFile(data, curriculum, file);
}
