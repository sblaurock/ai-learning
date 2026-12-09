import { constants } from 'node:fs';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import type { Attempt, Progress } from '../public/model.js';
import { SLUG } from './curriculum.ts';

export class UnknownTaskError extends Error {
  constructor(id: string) {
    super(`unknown task id "${id}"`);
    this.name = 'UnknownTaskError';
  }
}

export type ProgressStore = {
  file: string;
  orphans: string[];
  dropped: string[];
  read(): Progress;
  setTask(id: string, done: boolean): Promise<Progress>;
  addAttempt(chapterId: string, attempt: Attempt): Promise<Progress>;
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
  const dropped: string[] = [];
  const state = parseProgress(await readFile(real, 'utf8'), real, dropped);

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
    dropped,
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
    async addAttempt(chapterId, attempt) {
      // Checked first: a key like "__proto__" would reach Object.prototype here.
      if (!SLUG.test(chapterId)) throw new Error(`invalid chapter id "${chapterId}"`);
      // hasOwn, not ??=: "constructor" is a slug and would otherwise find Object's.
      const entry = Object.hasOwn(state.quizzes, chapterId)
        ? state.quizzes[chapterId]
        : (state.quizzes[chapterId] = { attempts: [] });
      entry.attempts.push(attempt);
      try {
        await save();
      } catch (err) {
        // By reference, since another save may have appended after this one.
        entry.attempts.splice(entry.attempts.indexOf(attempt), 1);
        if (entry.attempts.length === 0) delete state.quizzes[chapterId];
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

function parseProgress(text: string, file: string, dropped: string[]): Progress {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  if (!isRecord(data) || data.version !== 1) throw new Error(`${file}: expected a progress file with "version": 1`);
  // Refuse rather than default: starting from {} would erase the file on the next save.
  if (!isRecord(data.tasks)) throw new Error(`${file}: "tasks" must be an object`);
  return { version: 1, tasks: data.tasks as Progress['tasks'], quizzes: parseQuizzes(data.quizzes, file, dropped) };
}

// The shapes around attempts are refused when wrong, as tasks are. A single
// malformed attempt is only dropped, since refusing the file over one entry
// would lock the student out of all their progress.
function parseQuizzes(value: unknown, file: string, dropped: string[]): Progress['quizzes'] {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`${file}: "quizzes" must be an object`);
  const quizzes: Progress['quizzes'] = {};
  for (const [chapterId, entry] of Object.entries(value)) {
    // Assigning "__proto__" would change the object's prototype instead of adding a key.
    if (!SLUG.test(chapterId)) throw new Error(`${file}: quizzes key "${chapterId}" must be a lowercase slug`);
    if (!isRecord(entry) || !Array.isArray(entry.attempts)) {
      throw new Error(`${file}: quizzes.${chapterId} must be { "attempts": [...] }`);
    }
    const attempts: Attempt[] = [];
    entry.attempts.forEach((attempt: unknown, i: number) => {
      if (isAttempt(attempt)) attempts.push(attempt);
      else dropped.push(`quizzes.${chapterId}.attempts[${i}]`);
    });
    quizzes[chapterId] = { attempts };
  }
  return quizzes;
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string');

function isAttempt(value: unknown): value is Attempt {
  if (!isRecord(value)) return false;
  return typeof value.at === 'string' && typeof value.score === 'number' && typeof value.passed === 'boolean'
    && (value.graded === 'claude' || value.graded === 'self')
    && isStringArray(value.questions)
    && isRecord(value.missed) && Object.values(value.missed).every(m => m === true || (Array.isArray(m) && m.every(Number.isInteger)))
    && isRecord(value.feedback) && Object.values(value.feedback).every(isStringArray)
    && isRecord(value.answers) && Object.values(value.answers).every(a => typeof a === 'string');
}

// A rename within one directory replaces the file in a single step, so a
// crash mid-save leaves the previous file intact, never a truncated one.
async function writeAtomic(file: string, progress: Progress) {
  const temp = `${file}.tmp-${process.pid}`;
  await writeFile(temp, serialize(progress));
  await rename(temp, file);
}
