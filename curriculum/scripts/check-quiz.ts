// Validates a curriculum's quiz file and lists every problem, so a pool
// written by Claude Code or by hand is fixed in one pass.
import { parseArgs } from 'node:util';
import { CurriculumError, loadCurriculum } from '../lib/curriculum.ts';
import { loadQuizFile, QuizError, quizFileFor, quizWarnings } from '../lib/quiz.ts';

const USAGE = 'Usage: npm run check-quiz [-- <curriculum.json>]';

try {
  // `npm run check-quiz -- other.json` appends to the script's own default
  // path, so the last positional is the one the owner typed.
  let positionals: string[];
  try {
    ({ positionals } = parseArgs({ allowPositionals: true }));
  } catch (err) {
    console.error(`${(err as Error).message}\n${USAGE}`);
    process.exit(1);
  }
  const file = positionals.at(-1);
  if (!file) {
    console.error(USAGE);
    process.exit(1);
  }
  const curriculum = await loadCurriculum(file);
  const quizzes = await loadQuizFile(file, curriculum);
  if (!quizzes) {
    console.log(`No quiz file at ${quizFileFor(file)}.`);
  } else {
    for (const [id, quiz] of Object.entries(quizzes.chapters)) {
      const choice = quiz.questions.filter(q => q.type === 'choice').length;
      console.log(`${id}: ${quiz.questions.length} questions (${choice} choice, ${quiz.questions.length - choice} written), draws ${quiz.draw.choice} + ${quiz.draw.free}`);
      for (const warning of quizWarnings(quiz)) console.warn(`${id}: warning: ${warning}`);
    }
  }
} catch (err) {
  console.error(err instanceof CurriculumError || err instanceof QuizError ? err.message : err);
  process.exit(1);
}
