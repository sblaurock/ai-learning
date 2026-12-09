import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import {
  gradeChoices, scoreAttempt,
  type Attempt, type ChapterQuiz, type Curriculum, type FreeQuestion, type QuizFile,
} from '../public/model.js';
import type { Grade, Grader } from './grader.ts';
import { UnknownTaskError, type ProgressStore } from './progress-store.ts';

export type AppOptions = {
  curriculum: Curriculum;
  store: ProgressStore;
  publicDir: string;
  quizzes?: QuizFile | null;
  // Grades written answers. Without one, students grade their own.
  grade?: Grader | null;
  now?: () => Date;
  log?: (message: string) => void;
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// A task update is a few dozen bytes; anything near this is not the page talking.
const MAX_TASK_BYTES = 10_000;
// Room for several long written answers, but still bounded.
const MAX_ATTEMPT_BYTES = 64_000;
const ATTEMPT_ROUTE = /^\/api\/quizzes\/([a-z0-9-]+)\/attempts$/;

export function createApp({ curriculum, store, publicDir, quizzes = null, grade = null, now = () => new Date(), log = console.error }: AppOptions): Server {
  const root = resolve(publicDir);
  const grading = grade ? 'claude' : 'self';

  const server = createServer(async (req, res) => {
    try {
      // A page on another site can reach this loopback server by pointing its
      // own hostname at 127.0.0.1 (DNS rebinding), which makes its requests
      // same-origin and so skips the CORS protection. Such a request still
      // carries the attacker's hostname in Host, so only our own names pass.
      const { port } = server.address() as AddressInfo;
      if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
        return send(res, 421, TYPES['.txt'], 'Misdirected request');
      }
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET') return send(res, 405, TYPES['.txt'], 'Method not allowed');
      return await serveStatic(res, pathname);
    } catch (err) {
      log(`request failed: ${err instanceof Error ? err.stack : String(err)}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    }
  });
  return server;

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (pathname === '/api/curriculum' && req.method === 'GET') return sendJson(res, 200, curriculum);
    if (pathname === '/api/progress' && req.method === 'GET') return sendJson(res, 200, store.read());
    if (pathname === '/api/progress/task' && req.method === 'POST') return setTask(req, res);
    if (pathname === '/api/quizzes' && req.method === 'GET') return sendJson(res, 200, { grading, chapters: quizzes?.chapters ?? {} });
    const attemptRoute = ATTEMPT_ROUTE.exec(pathname);
    if (attemptRoute && req.method === 'POST') return addAttempt(req, res, attemptRoute[1]);
    return sendJson(res, 404, { error: 'not found' });
  }

  // Sends the error itself and returns null when the body can't be used.
  async function jsonBody(req: IncomingMessage, res: ServerResponse, limit: number): Promise<{ value: unknown } | null> {
    // A page on another site can only send JSON after a CORS preflight this
    // server never approves, so requiring it blocks cross-site form posts.
    if (!req.headers['content-type']?.startsWith('application/json')) {
      sendJson(res, 415, { error: 'expected application/json' });
      return null;
    }
    try {
      return { value: JSON.parse(await readBody(req, limit)) };
    } catch (err) {
      if (err instanceof BodyTooLargeError) sendJson(res, 413, { error: 'body too large' });
      else sendJson(res, 400, { error: 'body must be JSON' });
      return null;
    }
  }

  async function setTask(req: IncomingMessage, res: ServerResponse) {
    const body = await jsonBody(req, res, MAX_TASK_BYTES);
    if (!body) return;
    if (!isTaskUpdate(body.value)) return sendJson(res, 400, { error: 'expected { "id": string, "done": boolean }' });
    try {
      return sendJson(res, 200, await store.setTask(body.value.id, body.value.done));
    } catch (err) {
      if (err instanceof UnknownTaskError) return sendJson(res, 400, { error: err.message });
      throw err;
    }
  }

  async function addAttempt(req: IncomingMessage, res: ServerResponse, chapterId: string) {
    // hasOwn: the id comes from the URL, and "constructor" would find Object's.
    const quiz = quizzes && Object.hasOwn(quizzes.chapters, chapterId) ? quizzes.chapters[chapterId] : undefined;
    if (!quiz) return sendJson(res, 404, { error: `no quiz for chapter "${chapterId}"` });
    const body = await jsonBody(req, res, MAX_ATTEMPT_BYTES);
    if (!body) return;
    const problem = attemptProblem(body.value, quiz, grading);
    if (problem) return sendJson(res, 400, { error: problem });
    const { questions, choices, free, self } = body.value as AttemptRequest;

    const freeQuestions = questions
      .map(id => quiz.questions.find(q => q.id === id))
      .filter((q): q is FreeQuestion => q?.type === 'free');
    let grades: Grade[];
    try {
      grades = grade
        ? await Promise.all(freeQuestions.map(async q => {
          const result = await grade(q, free[q.id]);
          if (result.met.length !== q.rubric.length) throw new Error(`grader marked ${result.met.length} of ${q.rubric.length} points`);
          return result;
        }))
        : freeQuestions.map(q => ({ met: self?.[q.id] ?? [], feedback: [] }));
    } catch (err) {
      // Nothing is saved, so the page can keep the answers and offer a retry.
      log(`grading failed: ${err instanceof Error ? err.message : String(err)}`);
      return sendJson(res, 502, { error: 'grading failed; nothing was saved' });
    }

    const freeMet = Object.fromEntries(freeQuestions.map((q, i) => [q.id, grades[i].met]));
    const { score, passed, missed } = scoreAttempt(questions, gradeChoices(quiz, choices), freeMet);
    const attempt: Attempt = {
      at: now().toISOString(), score, passed, graded: grading, questions, missed,
      feedback: grade ? Object.fromEntries(freeQuestions.map((q, i) => [q.id, grades[i].feedback])) : {},
      answers: Object.fromEntries(freeQuestions.map(q => [q.id, free[q.id]])),
    };
    const progress = await store.addAttempt(chapterId, attempt);
    return sendJson(res, 201, { attempt, progress });
  }

  async function serveStatic(res: ServerResponse, pathname: string) {
    let relative: string;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      return send(res, 400, TYPES['.txt'], 'Bad request');
    }
    // readFile rejects a NUL byte with an error that would log as a server fault.
    if (relative.includes('\0')) return send(res, 404, TYPES['.txt'], 'Not found');
    if (relative.endsWith('/')) relative += 'index.html';
    const file = resolve(root, `.${relative}`);
    // resolve() has already collapsed any "..", so a path that ends up
    // outside root was an attempt to read something it shouldn't.
    if (!file.startsWith(root + sep)) return send(res, 404, TYPES['.txt'], 'Not found');
    const type = TYPES[extname(file)];
    if (!type) return send(res, 404, TYPES['.txt'], 'Not found');
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'EISDIR') return send(res, 404, TYPES['.txt'], 'Not found');
      throw err;
    }
    return send(res, 200, type, data);
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, {
    'Content-Type': type,
    // Revalidate every time, so edits to the page or the curriculum show on reload.
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function isTaskUpdate(value: unknown): value is { id: string; done: boolean } {
  if (typeof value !== 'object' || value === null) return false;
  const { id, done } = value as { id?: unknown; done?: unknown };
  return typeof id === 'string' && typeof done === 'boolean';
}

type AttemptRequest = {
  questions: string[];
  choices: Record<string, number>;
  free: Record<string, string>;
  self?: Record<string, boolean[]>;
};

// Every drawn question needs an answer of its own kind, so the score is
// always out of the questions the student actually saw.
function attemptProblem(value: unknown, quiz: ChapterQuiz, grading: 'claude' | 'self'): string | null {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObj(value)) return 'expected an object';
  const { questions, choices, free, self } = value;
  if (!Array.isArray(questions) || questions.length === 0 || !questions.every(id => typeof id === 'string')) {
    return 'questions must be a non-empty array of question ids';
  }
  if (new Set(questions).size !== questions.length) return 'questions must not repeat';
  if (!isObj(choices) || !isObj(free)) return 'choices and free must be objects';
  if (grading === 'self' && !isObj(self)) return 'self must hold a mark for each rubric point';
  for (const id of questions) {
    const question = quiz.questions.find(q => q.id === id);
    if (!question) return `unknown question "${id}"`;
    if (question.type === 'choice') {
      const choice = choices[id];
      if (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= question.options.length) {
        return `question "${id}" needs the index of a chosen option`;
      }
      continue;
    }
    const text = free[id];
    if (typeof text !== 'string' || text.trim() === '') return `question "${id}" needs a written answer`;
    if (grading === 'self') {
      const marks = (self as Record<string, unknown>)[id];
      if (!Array.isArray(marks) || marks.length !== question.rubric.length || !marks.every(m => typeof m === 'boolean')) {
        return `question "${id}" needs a true or false mark for each rubric point`;
      }
    }
  }
  return null;
}

class BodyTooLargeError extends Error {
  constructor() {
    super('body too large');
  }
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        // Destroying the socket here would reset the connection before the
        // 413 could be written, so stop keeping chunks and let the rest drain.
        req.removeAllListeners('data');
        req.resume();
        fail(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
