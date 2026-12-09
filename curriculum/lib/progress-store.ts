import { constants } from 'node:fs';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import type { Progress } from '../public/model.js';

export class UnknownTaskError extends Error {
  constructor(id: string) {
    super(`unknown task id "${id}"`);
    this.name = 'UnknownTaskError';
  }
}

export type ProgressStore = {
  file: string;
  orphans: string[];
  read(): Progress;
  setTask(id: string, done: boolean): Promise<Progress>;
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
  const state = parseProgress(await readFile(real, 'utf8'), real);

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

function parseProgress(text: string, file: string): Progress {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  if (!isRecord(data) || data.version !== 1) throw new Error(`${file}: expected a progress file with "version": 1`);
  // Refuse rather than default: starting from {} would erase the file on the next save.
  if (!isRecord(data.tasks)) throw new Error(`${file}: "tasks" must be an object`);
  return {
    version: 1,
    tasks: data.tasks as Progress['tasks'],
    quizzes: isRecord(data.quizzes) ? data.quizzes as Progress['quizzes'] : {},
  };
}

// A rename within one directory replaces the file in a single step, so a
// crash mid-save leaves the previous file intact, never a truncated one.
async function writeAtomic(file: string, progress: Progress) {
  const temp = `${file}.tmp-${process.pid}`;
  await writeFile(temp, serialize(progress));
  await rename(temp, file);
}
