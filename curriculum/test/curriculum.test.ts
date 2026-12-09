import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CurriculumError, curriculumProblems, loadCurriculum, validateCurriculum } from '../lib/curriculum.ts';
import { sampleCurriculum } from './fixtures.ts';

// These tests build deliberately invalid data, so `any` is the honest type
// for the edit callback: the point is to put wrong types where right ones go.
function broken(edit: (c: any) => void): unknown {
  const curriculum = sampleCurriculum();
  edit(curriculum);
  return curriculum;
}

function assertProblem(data: unknown, fragment: string) {
  const problems = curriculumProblems(data);
  assert.ok(problems.some(p => p.includes(fragment)), `expected a problem containing ${JSON.stringify(fragment)}, got:\n${problems.join('\n')}`);
}

test('the sample curriculum is valid', () => {
  assert.deepEqual(curriculumProblems(sampleCurriculum()), []);
});

test('a non-object file is rejected', () => {
  assert.deepEqual(curriculumProblems([]), ['the file must contain a JSON object']);
});

test('duplicate sibling ids are reported with their location', () => {
  assertProblem(broken(c => { c.chapters[0].sections[1].tasks[1].id = 'a'; }),
    'chapters[0] (one) > sections[1] (pair) > tasks[1] (a): duplicate id "a"');
});

test('the same id in different sections is fine', () => {
  assert.deepEqual(curriculumProblems(broken(c => { c.chapters[0].sections[0].tasks[0].id = 'a'; })), []);
});

test('ids must be lowercase slugs', () => {
  assertProblem(broken(c => { c.chapters[0].id = 'Chapter One'; }), 'id must be a lowercase slug');
});

test('titles are required', () => {
  assertProblem(broken(c => { delete c.chapters[1].sections[0].title; }), 'title must be a non-empty string');
});

test('chapters, sections and tasks must be non-empty arrays', () => {
  assertProblem(broken(c => { c.chapters[1].sections = []; }), 'sections must be a non-empty array');
  assertProblem(broken(c => { c.chapters[1].sections[0].tasks = 'none'; }), 'tasks must be a non-empty array');
});

test('minutes must be a positive whole number', () => {
  for (const minutes of [0, -5, 1.5, '30', undefined]) {
    assertProblem(broken(c => { c.chapters[1].sections[0].tasks[0].minutes = minutes; }), 'minutes must be a positive whole number');
  }
});

test('links must be absolute http(s) URLs', () => {
  for (const url of ['ftp://example.com', 'example.com', '']) {
    assertProblem(broken(c => { c.chapters[0].sections[0].tasks[0].links[0].url = url; }), 'url must be an absolute http(s) URL');
  }
});

test('links are optional', () => {
  assert.deepEqual(curriculumProblems(broken(c => { delete c.chapters[0].sections[0].tasks[0].links; })), []);
});

test('optional must be a boolean', () => {
  assertProblem(broken(c => { c.chapters[0].sections[2].optional = 'yes'; }), 'optional must be true or false');
});

test('every problem is reported, not just the first', () => {
  const data = broken(c => { c.chapters[0].title = ''; c.chapters[1].sections[0].tasks[0].minutes = 0; });
  assert.equal(curriculumProblems(data).length, 2);
});

test('validateCurriculum throws a CurriculumError listing the problems', () => {
  assert.throws(() => validateCurriculum(broken(c => { c.title = ''; }), 'mine.json'), (err: unknown) => {
    assert.ok(err instanceof CurriculumError);
    assert.match(err.message, /^mine\.json is not a valid curriculum:\n {2}- curriculum: title/);
    assert.equal(err.problems.length, 1);
    return true;
  });
});

test('loadCurriculum reads a valid file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'curriculum-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'sample.json');
  await writeFile(file, JSON.stringify(sampleCurriculum()));
  assert.deepEqual(await loadCurriculum(file), sampleCurriculum());
});

test('loadCurriculum reports invalid JSON as a CurriculumError', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'curriculum-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'bad.json');
  await writeFile(file, '{ "id": ');
  await assert.rejects(loadCurriculum(file), (err: unknown) => err instanceof CurriculumError && /invalid JSON/.test(err.message));
});

test('loadCurriculum reports a missing file as a CurriculumError', async () => {
  await assert.rejects(loadCurriculum('/nonexistent/curriculum.json'), (err: unknown) => err instanceof CurriculumError && /can't read the file/.test(err.message));
});
