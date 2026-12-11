import { readFile } from 'node:fs/promises';
import type { Curriculum } from '../public/model.js';

// Hand-written curricula are the main source of errors, so validation
// collects every problem instead of stopping at the first: one run of the
// server shows everything to fix.
export class CurriculumError extends Error {
  problems: string[];

  constructor(file: string, problems: string[]) {
    super(`${file} is not a valid curriculum:\n${problems.map(p => `  - ${p}`).join('\n')}`);
    this.name = 'CurriculumError';
    this.problems = problems;
  }
}

type Obj = Record<string, unknown>;

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const where = (path: string, value: unknown) => (isObj(value) && typeof value.id === 'string' ? `${path} (${value.id})` : path);

export function curriculumProblems(data: unknown): string[] {
  if (!isObj(data)) return ['the file must contain a JSON object'];

  const problems: string[] = [];
  const report = (at: string, message: string) => problems.push(`${at}: ${message}`);

  const checkId = (o: Obj, at: string, siblings: Set<string>) => {
    if (typeof o.id !== 'string' || !SLUG.test(o.id)) return report(at, 'id must be a lowercase slug like "prompt-caching"');
    if (siblings.has(o.id)) report(at, `duplicate id "${o.id}"`);
    siblings.add(o.id);
  };
  const checkText = (o: Obj, key: string, at: string, required: boolean) => {
    if (o[key] === undefined && !required) return;
    if (typeof o[key] !== 'string' || (o[key] as string).trim() === '') report(at, `${key} must be a non-empty string`);
  };
  const checkOptional = (o: Obj, at: string) => {
    if (o.optional !== undefined && typeof o.optional !== 'boolean') report(at, 'optional must be true or false');
  };
  const list = (o: Obj, key: string, at: string): unknown[] => {
    const value = o[key];
    if (Array.isArray(value) && value.length > 0) return value;
    report(at, `${key} must be a non-empty array`);
    return [];
  };

  checkId(data, 'curriculum', new Set());
  checkText(data, 'title', 'curriculum', true);
  checkText(data, 'checked', 'curriculum', false);
  checkText(data, 'intro', 'curriculum', false);

  const chapterIds = new Set<string>();
  list(data, 'chapters', 'curriculum').forEach((chapter, ci) => {
    const chapterAt = where(`chapters[${ci}]`, chapter);
    if (!isObj(chapter)) return report(chapterAt, 'must be an object');
    checkId(chapter, chapterAt, chapterIds);
    checkText(chapter, 'title', chapterAt, true);
    checkText(chapter, 'summary', chapterAt, false);
    checkOptional(chapter, chapterAt);

    const sectionIds = new Set<string>();
    list(chapter, 'sections', chapterAt).forEach((section, si) => {
      const sectionAt = where(`${chapterAt} > sections[${si}]`, section);
      if (!isObj(section)) return report(sectionAt, 'must be an object');
      checkId(section, sectionAt, sectionIds);
      checkText(section, 'title', sectionAt, true);
      checkText(section, 'summary', sectionAt, false);
      checkOptional(section, sectionAt);

      const taskIds = new Set<string>();
      list(section, 'tasks', sectionAt).forEach((task, ti) => {
        const taskAt = where(`${sectionAt} > tasks[${ti}]`, task);
        if (!isObj(task)) return report(taskAt, 'must be an object');
        checkId(task, taskAt, taskIds);
        checkText(task, 'title', taskAt, true);
        if (typeof task.minutes !== 'number' || !Number.isInteger(task.minutes) || task.minutes <= 0) {
          report(taskAt, 'minutes must be a positive whole number');
        }
        for (const key of ['read', 'skip', 'check']) checkText(task, key, taskAt, false);
        if (task.links === undefined) return;
        if (!Array.isArray(task.links)) return report(taskAt, 'links must be an array');
        task.links.forEach((link, li) => {
          const linkAt = `${taskAt} > links[${li}]`;
          if (!isObj(link)) return report(linkAt, 'must be an object');
          checkText(link, 'label', linkAt, true);
          if (typeof link.url !== 'string' || !/^https?:\/\//.test(link.url) || !URL.canParse(link.url)) {
            report(linkAt, 'url must be an absolute http(s) URL');
          }
        });
      });
    });
  });

  return problems;
}

export function validateCurriculum(data: unknown, file = 'curriculum'): Curriculum {
  const problems = curriculumProblems(data);
  if (problems.length > 0) throw new CurriculumError(file, problems);
  // Every field the type promises was checked just above.
  return data as Curriculum;
}

export async function loadCurriculum(file: string): Promise<Curriculum> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    throw new CurriculumError(file, [`can't read the file: ${(err as Error).message}`]);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new CurriculumError(file, [`invalid JSON: ${(err as Error).message}`]);
  }
  return validateCurriculum(data, file);
}
