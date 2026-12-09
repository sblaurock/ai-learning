import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { Curriculum } from '../public/model.js';
import { UnknownTaskError, type ProgressStore } from './progress-store.ts';

export type AppOptions = {
  curriculum: Curriculum;
  store: ProgressStore;
  publicDir: string;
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
const MAX_BODY_BYTES = 10_000;

export function createApp({ curriculum, store, publicDir, log = console.error }: AppOptions): Server {
  const root = resolve(publicDir);

  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET') return send(res, 405, TYPES['.txt'], 'Method not allowed');
      return await serveStatic(res, pathname);
    } catch (err) {
      log(`request failed: ${err instanceof Error ? err.stack : String(err)}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    }
  });

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (pathname === '/api/curriculum' && req.method === 'GET') return sendJson(res, 200, curriculum);
    if (pathname === '/api/progress' && req.method === 'GET') return sendJson(res, 200, store.read());
    if (pathname === '/api/progress/task' && req.method === 'POST') return setTask(req, res);
    return sendJson(res, 404, { error: 'not found' });
  }

  async function setTask(req: IncomingMessage, res: ServerResponse) {
    // A page on another site can only send JSON after a CORS preflight this
    // server never approves, so requiring it blocks cross-site form posts.
    if (!req.headers['content-type']?.startsWith('application/json')) {
      return sendJson(res, 415, { error: 'expected application/json' });
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return sendJson(res, 400, { error: 'body must be JSON' });
    }
    if (!isTaskUpdate(body)) return sendJson(res, 400, { error: 'expected { "id": string, "done": boolean }' });
    try {
      return sendJson(res, 200, await store.setTask(body.id, body.done));
    } catch (err) {
      if (err instanceof UnknownTaskError) return sendJson(res, 400, { error: err.message });
      throw err;
    }
  }

  async function serveStatic(res: ServerResponse, pathname: string) {
    let relative: string;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      return send(res, 400, TYPES['.txt'], 'Bad request');
    }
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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
