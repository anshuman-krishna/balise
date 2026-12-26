import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { CONFIG_FILE, readConfig } from '@balise/budgets';
import {
  ANSWERS_FILE,
  DOSSIER_FILE,
  DocumentKind,
  FilesUnreadable,
  gatherEvidence,
  Period,
  periodProblem,
  readAnswersFile,
  readDossier,
  renderDocument,
  type Fonts,
} from '@balise/documents';
import { readRegister, verifyRegister } from '@balise/evidence';
import { adopt, verifyEntries, type Position } from '@balise/ledger';
import { rgesn2024v2 } from '@balise/rule-packs';
import { GENESIS_PREV_HASH, LedgerEntry, Sha256, type OrganizationId } from '@balise/schemas';
import type { Holding } from './data.js';
import { bodyOf, cookieOf, DOCUMENT_POLICY, json, jsonOf, Problem, send, stored, type Answer } from './http.js';
import { askerOf, limiter, line, plainAddress, room } from './limits.js';
import { logError, plainLog, type Log } from './log.js';
import type { Scans } from './scans.js';
import type { Site } from './site.js';
import type { Holder, Scope, Tokens } from './tokens.js';

export interface ServerOptions {
  tokens: Tokens;
  /** asked with the organisation of the token, and never with anything a request says. */
  holdingOf: (organization: OrganizationId) => Holding;
  site?: Site;
  /** opens addresses for people nobody knows. without it, none is opened. */
  scans?: Scans;
  fonts: Fonts;
  /** what documents are signed with. */
  tool: string;
  /** where people reach it, behind whatever answers https for it. */
  publicUrl?: URL;
  /** the address of that web server, which is believed about who is asking. without one nobody is. */
  proxy?: string;
  now?: () => Date;
  /** one line for each request: never a query, never a token. */
  log?: Log;
}

export interface RunningServer {
  port: number;
  close: () => Promise<void>;
}

const FILES = [CONFIG_FILE, DOSSIER_FILE, ANSWERS_FILE] as const;
const MAX_FILE_BYTES = 256_000;
const MAX_PUSH_BYTES = 32_000_000;
const SESSION_MS = 12 * 3_600_000;
/** for each token, so that signing in often ends the sessions of nobody else. */
const MOST_SESSIONS = 20;

const Push = z.strictObject({
  entries: z.array(LedgerEntry).min(1).max(200),
  /** the captures these entries name, by digest. */
  captures: z.record(Sha256, z.unknown()),
});

interface Call {
  request: IncomingMessage;
  url: URL;
  /** the variable part of the path. */
  name: string;
  /** who is asking, before anything about them is known. */
  asker: string;
}
interface HeldCall extends Call {
  holder: Holder;
  holding: Holding;
}

type Route = { method: string; path: RegExp } & (
  | { scope: null; handle: (call: Call) => Promise<Answer> }
  /** `any`: whoever holds a token at all. */
  | { scope: Scope | 'any'; handle: (call: HeldCall) => Promise<Answer> }
);

export async function startServer(options: ServerOptions, listen: { host: string; port: number }): Promise<RunningServer> {
  const { tokens, holdingOf, site, scans, publicUrl, fonts, tool, now = () => new Date() } = options;
  const log = plainLog(options.log ?? (() => {}));
  const secure = publicUrl?.protocol === 'https:';
  const sessions = new Map<string, { holder: Holder; until: number }>();
  const limits = {
    request: limiter({ burst: 300, seconds: 0.2 }),
    signIn: limiter({ burst: 10, seconds: 30 }),
    push: limiter({ burst: 60, seconds: 1 }),
    document: limiter({ burst: 10, seconds: 5 }),
  };
  // what is sent and what is asked for is in memory whole, so there is a number to how much of it there is
  // at once: a token gone wild is a matter for its own organisation.
  const pushing = room({ each: 1, all: 4 });
  const reading = line(4);
  const pass = (limit: keyof typeof limits, key: string) => {
    const wait = limits[limit].wait(key);
    if (wait > 0) throw new Problem(429, 'too-often', { wait });
  };
  let cookieName = '';

  const holderOf = async (request: IncomingMessage): Promise<Holder> => {
    const bearer = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (bearer !== undefined) {
      const holder = await tokens.holderOf(bearer);
      if (holder !== null) return holder;
    }
    const session = sessions.get(cookieOf(request, cookieName) ?? '');
    if (bearer === undefined && session !== undefined && session.until > now().getTime() && (await tokens.isLive(session.holder.tokenId))) {
      return session.holder;
    }
    throw new Problem(401, 'who-is-asking');
  };

  const routes: Route[] = [
    {
      method: 'GET',
      path: /^\/api\/session$/,
      scope: null,
      handle: async ({ request }) => {
        const holder = await holderOf(request).catch((error: unknown) => {
          if (error instanceof Problem) return null;
          throw error;
        });
        return json({ organization: holder?.organization ?? null, scans: scans === undefined ? null : { keptMinutes: scans.keptMinutes } });
      },
    },
    {
      // a page keeps no token: it hands it in once, for a cookie its scripts cannot see.
      method: 'POST',
      path: /^\/api\/session$/,
      scope: null,
      handle: async ({ request, asker }) => {
        pass('signIn', asker);
        const { token } = z.object({ token: z.string() }).catch({ token: '' }).parse(await jsonOf(request, 1_000));
        const holder = await tokens.holderOf(token);
        if (holder === null || !holder.scopes.includes('read')) throw new Problem(401, 'who-is-asking');
        const at = now().getTime();
        for (const [old, { until }] of sessions) if (until <= at) sessions.delete(old);
        const own = [...sessions].filter(([, session]) => session.holder.tokenId === holder.tokenId);
        if (own.length >= MOST_SESSIONS) sessions.delete(own[0]![0]);
        const id = randomBytes(32).toString('base64url');
        sessions.set(id, { holder: { ...holder, scopes: ['read'] }, until: at + SESSION_MS });
        const flags = `Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
        return json({ organization: holder.organization }, { headers: { 'set-cookie': `${cookieName}=${id}; ${flags}` } });
      },
    },
    {
      method: 'DELETE',
      path: /^\/api\/session$/,
      scope: 'any',
      handle: async ({ request }) => {
        sessions.delete(cookieOf(request, cookieName) ?? '');
        return { status: 204, headers: { 'set-cookie': `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}` } };
      },
    },
    {
      method: 'GET',
      path: /^\/api\/register$/,
      scope: 'any',
      handle: async ({ url, holder, holding }) => {
        const head = await holding.register.head(holder.organization);
        const answer = { organization: holder.organization, head: head === undefined ? null : positionOf(head) };
        // what is in a register is for those who may read it. where it ends, for those who add to it too.
        if (!holder.scopes.includes('read')) return json(answer);
        const after = z.coerce.number().int().min(-1).catch(-1).parse(url.searchParams.get('after') ?? -1);
        return json({ ...answer, entries: await holding.register.read(holder.organization, after + 1) });
      },
    },
    {
      method: 'POST',
      path: /^\/api\/register$/,
      scope: 'ingest',
      handle: async ({ request, holder, holding }) => {
        pass('push', holder.tokenId);
        const leave = pushing(holder.organization);
        if (leave === null) throw new Problem(429, 'busy', { wait: 2 });
        try {
          const pushed = Push.safeParse(await jsonOf(request, MAX_PUSH_BYTES));
          if (!pushed.success) throw new Problem(422, 'not-a-push');
          return json({ head: await take(pushed.data, holder, holding) });
        } finally {
          leave();
        }
      },
    },
    {
      method: 'GET',
      path: /^\/api\/captures\/([0-9a-f]{64})$/,
      scope: 'read',
      handle: async ({ name, holding }) => {
        const capture = await holding.register.getCapture(name);
        if (capture === undefined) throw new Problem(404, 'no-such-capture');
        return json(capture);
      },
    },
    {
      method: 'GET',
      path: /^\/api\/files$/,
      scope: 'read',
      handle: async ({ holding }) => json(await filesOf(holding)),
    },
    {
      method: 'PUT',
      path: /^\/api\/files\/([a-z.]+)$/,
      scope: 'ingest',
      handle: async ({ request, name, holder, holding: { folder } }) => {
        pass('push', holder.tokenId);
        const file = FILES.find((one) => one === name);
        if (file === undefined) throw new Problem(404, 'no-such-file');
        const text = (await bodyOf(request, MAX_FILE_BYTES)).toString('utf8');
        if (!(await isReadable(file, text, folder))) throw new Problem(422, 'unreadable');
        await mkdir(folder, { recursive: true });
        const draft = join(folder, `.${file}.${randomBytes(6).toString('hex')}`);
        await writeFile(draft, text);
        await rename(draft, join(folder, file));
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      path: /^\/api\/documents\/([a-z]+)$/,
      scope: 'read',
      handle: async ({ url, name, holder, holding }) => {
        pass('document', holder.tokenId);
        const kind = DocumentKind.safeParse(name);
        const locale = z.enum(['fr', 'en']).safeParse(url.searchParams.get('lang'));
        const period = Period.nullable().safeParse(
          name === 'rapport' ? { from: url.searchParams.get('from'), to: url.searchParams.get('to') } : null,
        );
        if (!kind.success || !locale.success || !period.success) throw new Problem(400, 'not-a-document');
        const wrong = period.data === null ? null : periodProblem(period.data, now());
        if (wrong !== null) throw new Problem(400, 'not-a-period', { wrong });
        const files = await filesOf(holding);
        const { [CONFIG_FILE]: config, [DOSSIER_FILE]: dossier } = files;
        if (config === null || dossier === null) throw new Problem(409, 'files-missing', { file: config === null ? CONFIG_FILE : DOSSIER_FILE });
        const entries = await holding.register.read(holder.organization);
        if (entries.length === 0) throw new Problem(409, 'register-empty');
        if (verifyEntries(entries, holder.organization).status === 'broken') throw new Problem(409, 'register-broken');
        const evidence = await gatherEvidence({
          ...{ kind: kind.data, locale: locale.data, period: period.data, tool, now: now(), config, dossier, entries },
          getCapture: (digest) => holding.register.getCapture(digest),
        }).catch((error: unknown) => {
          throw error instanceof FilesUnreadable ? new Problem(409, 'unreadable', { file: error.file, issues: error.issues }) : error;
        });
        return {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': DOCUMENT_POLICY,
          },
          body: renderDocument(evidence, fonts),
        };
      },
    },
  ];

  if (scans !== undefined) routes.push(...scanRoutes(scans));
  const hosts = new Set<string>(publicUrl === undefined ? [] : [publicUrl.host]);
  const proxy = options.proxy === undefined ? undefined : plainAddress(options.proxy);

  const respond = async (request: IncomingMessage, response: ServerResponse): Promise<Answer> => {
    // a name somebody pointed at this address is not ours, whoever's browser believes it.
    if (!hosts.has(request.headers.host ?? '')) throw new Problem(421, 'not-this-host');
    const url = URL.parse(request.url ?? '/', 'http://localhost');
    if (url === null) throw new Problem(400, 'not-an-address');
    if (!url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new Problem(405, 'not-allowed');
      if (site === undefined) throw new Problem(404, 'no-such-page');
      return site.answer(url.pathname, request);
    }
    if (isForeign(request)) throw new Problem(403, 'another-site');
    const asker = askerOf(addressOf(request, proxy));
    pass('request', asker);
    const known = routes.filter(({ path }) => path.test(url.pathname));
    if (known.length === 0) throw new Problem(404, 'no-such-page');
    const route = known.find(({ method }) => method === request.method);
    if (route === undefined) throw new Problem(405, 'not-allowed');
    const call = { request, url, asker, name: route.path.exec(url.pathname)![1] ?? '' };
    if (route.scope === null) return route.handle(call);
    const holder = await holderOf(request);
    if (route.scope !== 'any' && !holder.scopes.includes(route.scope)) throw new Problem(403, 'not-allowed');
    if (route.scope !== 'ingest') {
      const leave = await reading(holder.organization);
      // an answer is there until it is sent, however slowly somebody reads it.
      if (response.destroyed) leave();
      else response.once('close', leave);
    }
    return route.handle({ ...call, holder, holding: holdingOf(holder.organization) });
  };

  const server = createServer(async (request, response) => {
    // asked before the last answer was out. no browser and no web server does that, and what is answered would pile up here.
    if (response.socket === null) return void request.socket.destroy();
    const started = performance.now();
    let answer: Answer;
    try {
      answer = await respond(request, response);
    } catch (error) {
      const problem = error instanceof Problem ? error : new Problem(500, 'failed');
      if (problem !== error) logError(log, error);
      const wait = problem.detail.wait;
      answer = json(
        { error: problem.code, ...problem.detail },
        { status: problem.status, ...(wait === undefined ? {} : { headers: { 'retry-after': String(wait) } }) },
      );
    }
    try {
      await send(request, response, answer, secure);
    } catch (error) {
      response.destroy(error as Error);
    }
    // the number of a scan opens it, so the log has the beginning of a number only.
    const path = (request.url ?? '/').split('?')[0]!.replace(/[0-9a-f]{32,}/g, (number) => `${number.slice(0, 8)}...`);
    log(`${request.method} ${path} ${answer.status ?? 200} ${Math.round(performance.now() - started)} ms`);
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 60_000;
  server.timeout = 60_000;
  server.maxConnections = 500;
  server.listen(listen.port, listen.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  for (const name of ['127.0.0.1', 'localhost', '[::1]']) hosts.add(`${name}:${port}`);
  cookieName = secure ? '__Host-balise' : `balise-${port}`;

  return {
    port,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await Promise.all([once(server, 'close'), scans?.close()]);
    },
  };
}

/** whoever has the number of a scan may read it and delete it, and nobody else learns that there is one. */
function scanRoutes(scans: Scans): Route[] {
  const noSuchScan = () => new Problem(404, 'no-such-scan');
  return [
    {
      method: 'POST',
      path: /^\/api\/scans$/,
      scope: null,
      handle: async ({ request, asker }) => {
        const { address } = z.object({ address: z.string() }).catch({ address: '' }).parse(await jsonOf(request, 10_000));
        return json(scans.ask(address, asker), { status: 202 });
      },
    },
    {
      method: 'GET',
      path: /^\/api\/scans\/([0-9a-f]{32})$/,
      scope: null,
      handle: async ({ request, name }) => {
        const found = scans.read(name);
        if (found === null) throw noSuchScan();
        return 'plain' in found ? stored(found, request) : json(found);
      },
    },
    {
      method: 'DELETE',
      path: /^\/api\/scans\/([0-9a-f]{32})$/,
      scope: null,
      handle: async ({ name }) => {
        if (!scans.forget(name)) throw noSuchScan();
        return { status: 204 };
      },
    },
  ];
}

const positionOf = ({ sequence, entryHash }: Position): Position => ({ sequence, entryHash });

/** adds what was sent to the register, all of it or nothing, and says where the register ends then. */
async function take({ entries, captures }: z.infer<typeof Push>, { organization }: Holder, { register }: Holding): Promise<Position> {
  if (entries.some(({ organizationId }) => organizationId !== organization)) throw new Problem(403, 'not-yours');
  const elsewhere = (head: Position | undefined) => new Problem(409, 'other-head', { head: head === undefined ? null : positionOf(head) });
  const before = await register.head(organization);
  if (entries[0]!.prevHash !== (before?.entryHash ?? GENESIS_PREV_HASH)) throw elsewhere(before);
  // everything is checked before anything is written.
  const { findings } = await verifyRegister(entries, (digest) => captures[digest] ?? register.getCapture(digest));
  if (findings.length > 0) throw new Problem(422, 'does-not-verify', { findings });
  // a capture no entry names is evidence of nothing, and is not kept.
  const named = readRegister(entries).sessions.flatMap(({ value }) => value.runs.map(({ capture }) => capture));
  for (const digest of named) if (captures[digest] !== undefined) await register.putCapture(captures[digest]);
  const adoption = await adopt(register, organization, entries);
  if (adoption.status === 'ends-elsewhere') throw elsewhere(adoption.head);
  return positionOf(entries.at(-1)!);
}

/** a request some other site made the visitor's browser send. */
function isForeign({ headers }: IncomingMessage): boolean {
  const from = headers['sec-fetch-site'];
  if (from !== undefined && from !== 'same-origin' && from !== 'none') return true;
  const { origin } = headers;
  return origin !== undefined && !(URL.canParse(origin) && new URL(origin).host === headers.host);
}

/**
 * anybody can send a header. only the web server that was named is believed about
 * who is asking, and only about the last address: those before it are whatever the
 * visitor claimed.
 */
function addressOf({ socket, headers }: IncomingMessage, proxy: string | undefined): string {
  const peer = plainAddress(socket.remoteAddress ?? '');
  if (proxy === undefined || peer !== proxy) return peer;
  const told = String(headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim();
  return isIP(told) === 0 ? peer : told;
}

async function filesOf({ folder }: Holding): Promise<Record<(typeof FILES)[number], string | null>> {
  const read = (file: string) =>
    readFile(join(folder, file), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
  const [config, dossier, answers] = await Promise.all(FILES.map(read));
  return { [CONFIG_FILE]: config!, [DOSSIER_FILE]: dossier!, [ANSWERS_FILE]: answers! };
}

/** the reasons are for whoever has the file: the tool that sends it gives them, in their language. */
async function isReadable(file: (typeof FILES)[number], text: string, folder: string): Promise<boolean> {
  if (file === CONFIG_FILE) return readConfig(text, 'en').status === 'ok';
  if (file === ANSWERS_FILE) return readAnswersFile(text, rgesn2024v2, 'en').status === 'ok';
  const config = await readFile(join(folder, CONFIG_FILE), 'utf8').catch(() => '');
  const read = readConfig(config, 'en');
  return read.status === 'ok' && readDossier(text, read.config, 'en').status === 'ok';
}
