import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createApp } from './lib/app.ts';
import { CurriculumError, loadCurriculum } from './lib/curriculum.ts';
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
  const server = createApp({ curriculum, store, publicDir: join(import.meta.dirname, 'public') });
  server.on('error', err => {
    console.error(`Can't listen on port ${port}: ${err.message}`);
    process.exit(1);
  });
  // Loopback only: the server writes files and has no authentication.
  server.listen(port, '127.0.0.1', () => {
    console.log(`${curriculum.title}: http://127.0.0.1:${port}\nProgress is saved to ${store.file}`);
  });
} catch (err) {
  console.error(err instanceof CurriculumError ? err.message : err);
  process.exit(1);
}
