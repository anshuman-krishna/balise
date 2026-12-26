import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { DOCUMENT_POLICY, store, stored, type Answer, type Stored } from './http.js';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

export interface Site {
  /** a file by its path, and the app itself for any other: it has pages of its own. */
  answer(path: string, request: IncomingMessage): Answer;
}

/**
 * the built app, read once. a request is looked up in the list of files there
 * were at the start, so no path of its making ever reaches the disk.
 */
export async function loadSite(folder: string): Promise<Site> {
  const files = new Map<string, Stored>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || type === undefined) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${relative(folder, path).split(sep).join('/')}`, store(type, await readFile(path)));
  }
  if (!files.has('/index.html')) throw new Error(`there is no index.html in ${folder}`);

  return {
    answer: (path, request) => {
      const name = files.has(path) ? path : '/index.html';
      const file = files.get(name)!;
      const answer = stored(file, request);
      return {
        ...answer,
        headers: {
          ...answer.headers,
          // the names of these files carry a digest of what is in them.
          'cache-control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
          // the only other pages there are the documents of the sample.
          ...(file.type.startsWith('text/html') && name !== '/index.html' ? { 'content-security-policy': DOCUMENT_POLICY } : {}),
        },
      };
    },
  };
}
