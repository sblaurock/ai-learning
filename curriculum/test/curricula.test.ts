import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadCurriculum } from '../lib/curriculum.ts';
import { loadQuizFile } from '../lib/quiz.ts';

const dir = join(import.meta.dirname, '..', 'curricula');
const names = await readdir(dir);
const curricula = names.filter(name => name.endsWith('.json') && !name.includes('.progress.') && !name.includes('.quiz.'));
const examples = names.filter(name => name.endsWith('.progress.example.json'));

test('there is at least one curriculum', () => {
  assert.ok(curricula.length > 0);
});

for (const name of curricula) {
  test(`${name} is a valid curriculum`, async () => {
    await loadCurriculum(join(dir, name));
  });

  test(`${name}'s quiz file, if it has one, is valid`, async () => {
    const file = join(dir, name);
    await loadQuizFile(file, await loadCurriculum(file));
  });

  test(`${name} has an example progress file`, () => {
    assert.ok(examples.includes(name.replace(/\.json$/, '.progress.example.json')));
  });
}

for (const name of examples) {
  test(`${name} is an empty starting point`, async () => {
    assert.deepEqual(JSON.parse(await readFile(join(dir, name), 'utf8')), { version: 1, tasks: {}, quizzes: {} });
  });
}
