import { join } from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { createApp } from './lib/app.ts';
import { CurriculumError, loadCurriculum } from './lib/curriculum.ts';
import { createGrader } from './lib/grader.ts';
import { loadQuizFile, QuizError } from './lib/quiz.ts';
import { openProgressStore } from './lib/progress-store.ts';
import { allTaskPaths } from './public/model.js';

const USAGE = 'Usage: node server.ts <curriculum.json> [--port 4321]';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string', default: '4321' } },
});

const file = positionals[0];
if (!file) {
  console.error(USAGE);
  process.exit(1);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`--port must be a whole number from 0 to 65535, not "${values.port}"\n${USAGE}`);
  process.exit(1);
}

try {
  const curriculum = await loadCurriculum(file);
  const store = await openProgressStore(file, new Set(allTaskPaths(curriculum)));
  if (store.orphans.length > 0) {
    console.warn(`${store.file} has progress for tasks no longer in the curriculum. They are kept but not shown:\n${store.orphans.map(id => `  - ${id}`).join('\n')}`);
  }
  if (store.dropped.length > 0) {
    console.warn(`${store.file} has quiz attempts that couldn't be read. They are ignored and will be removed on the next save:\n${store.dropped.map(p => `  - ${p}`).join('\n')}`);
  }
  const quizzes = await loadQuizFile(file, curriculum);
  const staleQuizzes = Object.keys(store.read().quizzes).filter(id => !quizzes || !Object.hasOwn(quizzes.chapters, id));
  if (staleQuizzes.length > 0) {
    console.warn(`${store.file} has quiz attempts for chapters that no longer have a quiz. They are kept but not shown:\n${staleQuizzes.map(id => `  - ${id}`).join('\n')}`);
  }
  // The SDK reads the key itself; it's checked here only to pick the mode.
  const grade = process.env.ANTHROPIC_API_KEY ? createGrader(new Anthropic()) : null;
  const server = createApp({ curriculum, store, quizzes, grade, publicDir: join(import.meta.dirname, 'public') });
  server.on('error', err => {
    console.error(`Can't listen on port ${port}: ${err.message}`);
    process.exit(1);
  });
  // Loopback only: the server writes files and has no authentication.
  server.listen(port, '127.0.0.1', () => {
    console.log(`${curriculum.title}: http://127.0.0.1:${port}\nProgress is saved to ${store.file}`);
    if (quizzes) {
      console.log(grade
        ? 'Quiz answers are graded by Claude.'
        : 'No ANTHROPIC_API_KEY set, so written quiz answers are self-graded. Add one to .env to have Claude grade them.');
    }
  });
} catch (err) {
  console.error(err instanceof CurriculumError || err instanceof QuizError ? err.message : err);
  process.exit(1);
}
