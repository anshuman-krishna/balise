import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';

/** what a request is refused with. the code is for programs: whoever shows it words it in the reader's language. */
export class Problem extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: Record<string, unknown>;

  constructor(status: number, code: string, detail: Record<string, unknown> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export const json = (value: unknown, answer: Omit<Answer, 'body'> = {}): Answer => ({
  ...answer,
  headers: { 'content-type': 'application/json; charset=utf-8', ...answer.headers },
  body: JSON.stringify(value),
});

/** an answer that is given more than once. however many are reading it, it is in memory once. */
export interface Stored {
  type: string;
  plain: Buffer;
  /** null for what does not get smaller. */
  packed: Buffer | null;
}

export function store(type: string, plain: Buffer): Stored {
  return { type, plain, packed: type === 'font/woff2' ? null : gzipSync(plain) };
}

export function stored({ type, plain, packed }: Stored, { headers }: IncomingMessage): Answer {
  const packs = packed !== null && takesGzip(headers);
  return {
    headers: { 'content-type': type, vary: 'accept-encoding', ...(packs ? { 'content-encoding': 'gzip' } : {}) },
    body: packs ? packed : plain,
  };
}

const takesGzip = (headers: IncomingHttpHeaders) => /\bgzip\b/.test(String(headers['accept-encoding'] ?? ''));

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  'cache-control': 'no-store',
};

/** a document is shown inside a page of ours, where it can neither run nor reach anything. */
export const DOCUMENT_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox";

const compress = promisify(gzip);
/** below this the headers weigh more than what is saved. */
const WORTH_COMPRESSING = 1_024;

export async function send(request: IncomingMessage, response: ServerResponse, answer: Answer, secure: boolean): Promise<void> {
  const { status = 200, headers = {}, body = '' } = answer;
  const all: Record<string, string> = {
    ...HEADERS,
    ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    ...headers,
  };
  if (status === 204) {
    // it has no content, and may not name the length of any (RFC 9110, 8.6).
    response.writeHead(status, all).end();
    request.resume();
    return;
  }
  let bytes = typeof body === 'string' ? Buffer.from(body) : body;
  if (takesGzip(request.headers) && all['content-encoding'] === undefined && bytes.length > WORTH_COMPRESSING && /json|html/.test(all['content-type'] ?? '')) {
    bytes = await compress(bytes);
    all['content-encoding'] = 'gzip';
    all.vary = 'accept-encoding';
  }
  // what is left of a body is read and dropped: to cut the connection would be to cut off the answer as well.
  request.resume();
  response.writeHead(status, { ...all, 'content-length': bytes.length });
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

export async function bodyOf(request: IncomingMessage, limit: number): Promise<Buffer> {
  if (Number(request.headers['content-length'] ?? 0) > limit) throw new Problem(413, 'too-large', { limit });
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new Problem(413, 'too-large', { limit });
      chunks.push(chunk);
    }
  } catch (error) {
    // whoever was sending is gone, which is nothing that went wrong here.
    throw request.complete || error instanceof Problem ? error : new Problem(400, 'cut-short');
  }
  return Buffer.concat(chunks);
}

/** only what says it is json: a form on another site can send anything but that without asking first. */
export async function jsonOf(request: IncomingMessage, limit: number): Promise<unknown> {
  if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) throw new Problem(415, 'not-json');
  const text = (await bodyOf(request, limit)).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(400, 'not-json');
  }
}

export function cookieOf(request: IncomingMessage, name: string): string | undefined {
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at !== -1 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}
