import type { Curriculum, Progress } from '../public/model.js';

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
