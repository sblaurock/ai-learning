import type { Curriculum, Progress, QuizFile } from '../public/model.js';

// Small enough to reason about by hand, but it covers every shape the model
// cares about: a one-task section, a multi-task section, an optional section
// and an optional chapter.
export function sampleCurriculum(): Curriculum {
  return {
    id: 'sample',
    title: 'Sample',
    chapters: [
      {
        id: 'one',
        title: 'One',
        sections: [
          { id: 'solo', title: 'Solo', tasks: [{ id: 'watch', title: 'Watch', minutes: 30, links: [{ label: 'Video', url: 'https://example.com/v' }] }] },
          { id: 'pair', title: 'Pair', tasks: [{ id: 'a', title: 'A', minutes: 20 }, { id: 'b', title: 'B', minutes: 70, read: 'All of it', check: 'Why?' }] },
          { id: 'extra', title: 'Extra', optional: true, tasks: [{ id: 'x', title: 'X', minutes: 15 }] },
        ],
      },
      { id: 'two', title: 'Two', sections: [{ id: 'only', title: 'Only', tasks: [{ id: 'c', title: 'C', minutes: 10 }] }] },
      { id: 'later', title: 'Later', optional: true, sections: [{ id: 'more', title: 'More', tasks: [{ id: 'd', title: 'D', minutes: 5 }] }] },
    ],
  };
}

export function emptyProgress(): Progress {
  return { version: 1, tasks: {}, quizzes: {} };
}

export function progressWith(...paths: string[]): Progress {
  const progress = emptyProgress();
  for (const path of paths) progress.tasks[path] = { done: true, doneAt: '2026-12-08T00:00:00.000Z' };
  return progress;
}

// Chapter "one" has two required sections, solo and pair. c4 and f1 each
// cover both, so a draw can cover the chapter with a single question.
export function sampleQuiz(): QuizFile {
  return {
    version: 1,
    chapters: {
      one: {
        draw: { choice: 2, free: 1 },
        questions: [
          { id: 'c1', type: 'choice', prompt: 'P1?', options: ['right', 'wrong'], answer: 0, explanation: 'E1', covers: ['one/solo/watch'] },
          { id: 'c2', type: 'choice', prompt: 'P2?', options: ['wrong', 'right'], answer: 1, explanation: 'E2', covers: ['one/pair/a'] },
          { id: 'c3', type: 'choice', prompt: 'P3?', options: ['wrong', 'wrong', 'right'], answer: 2, explanation: 'E3', covers: ['one/pair/b'] },
          { id: 'c4', type: 'choice', prompt: 'P4?', options: ['wrong', 'right'], answer: 1, explanation: 'E4', covers: ['one/solo/watch', 'one/pair/a'] },
          {
            id: 'f1', type: 'free', prompt: 'Explain.', modelAnswer: 'M1',
            rubric: [{ point: 'R1', covers: ['one/pair/b'] }, { point: 'R2', covers: ['one/solo/watch'] }],
          },
        ],
      },
    },
  };
}

// A small deterministic random source (mulberry32), so draws are repeatable in tests.
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
