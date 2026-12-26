import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkHtml, holds } from '@balise/documents';
import { packagedFonts } from '@balise/documents/fonts';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { openFileRegister } from '@balise/ledger/file';
import type { LedgerEntry, OrganizationId } from '@balise/schemas';
import { openData, type DataFolder } from '../src/data.js';
import { loadSite } from '../src/site.js';
import { startServer, type RunningServer, type ServerOptions } from '../src/server.js';
import type { Scope, TokenFile } from '../src/tokens.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SEXTANT = 'atelier-sextant' as OrganizationId;
const BOUSSOLE = 'atelier-boussole' as OrganizationId;
const HOUR = 3_600_000;

const CONFIG = `version: 1
service: Démarches en ligne
base_url: https://sevre-et-loire.example
scenarios:
  - { id: accueil, path: /accueil, label: Accueil }
profiles: [mobile-4g]
passes: [cold]
reference_model: swd@4.0
budgets:
  - scope: service
    bytes: { fail: 900KB }
`;
const dossierOf = (supplier: string) => `version: 1
supplier: ${supplier}
buyer: Métropole de Sèvre-et-Loire
contract: { reference: 2025-007 }
`;

let folder: string;
let data: DataFolder;
let tokens: TokenFile;
let server: RunningServer;
let clock: number;
let lines: string[];
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-server-'));
  clock = Date.parse('2026-09-01T08:00:00.000Z');
  lines = [];
  data = await openData(join(folder, 'data'), () => new Date(clock));
  ({ tokens } = data);
  await mkdir(join(folder, 'app', 'assets'), { recursive: true });
  await writeFile(join(folder, 'app', 'index.html'), '<!doctype html><title>balise</title>');
  await writeFile(join(folder, 'app', 'assets', 'index-abc.js'), 'export {};');
});
afterEach(async () => {
  await server.close();
  await rm(folder, { recursive: true, force: true });
});

const placeOf = (organization: string) => join(folder, 'data', 'registers', organization);
const registerOf = (organization: string) => openFileRegister(join(placeOf(organization), '.balise'));

async function start(more: Partial<ServerOptions> = {}): Promise<void> {
  server = await startServer(
    {
      ...data,
      site: await loadSite(join(folder, 'app')),
      fonts: await packagedFonts(),
      tool: 'balise test',
      now: () => new Date(clock),
      log: (line) => lines.push(line),
      ...more,
    },
    { host: '127.0.0.1', port: 0 },
  );
}

const tokenFor = async (organization: OrganizationId, ...scopes: Scope[]) =>
  (await tokens.create({ organization, scopes, name: 'test', days: 30 })).token;

interface Heard {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: Record<string, never> & { error?: string };
}

/** node's own client, because a browser's would not let a test send another host name. */
function ask(path: string, { method = 'GET', token, body, headers = {} }: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Heard> {
  return new Promise((resolve, reject) => {
    const content = body === undefined || typeof body === 'string' ? body : JSON.stringify(body);
    // a request that is sent in pieces has no length to tell.
    const length = content === undefined || headers['transfer-encoding'] !== undefined ? {} : { 'content-length': String(Buffer.byteLength(content)) };
    const sent = httpRequest(
      {
        ...{ host: '127.0.0.1', port: server.port, path, method },
        headers: {
          ...(content === undefined ? {} : { 'content-type': 'application/json' }),
          ...length,
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...headers,
        },
      },
      async (response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk as Buffer);
        const text = Buffer.concat(chunks).toString('utf8');
        const isJson = /json/.test(String(response.headers['content-type']));
        resolve({ status: response.statusCode!, headers: response.headers, text, json: isJson ? JSON.parse(text) : {} });
      },
    );
    sent.on('error', reject);
    sent.end(content);
  });
}

/** a register written elsewhere, and what a push of its entries carries. */
async function elsewhere(organization: OrganizationId, bytes: number, sessions = 2) {
  const register = new TestRegister(undefined, undefined, organization);
  for (let index = 0; index < sessions; index += 1) {
    await register.measured({ ...scenarioOf('accueil'), label: 'Accueil' }, around(bytes + index * 100));
  }
  const entries = await register.entries();
  const push = (some: readonly LedgerEntry[] = entries) => ({ entries: some, captures: Object.fromEntries(register.captures) });
  return { register, entries, push };
}

const DATA_ROUTES = ['/api/register', `/api/captures/${'a'.repeat(64)}`, '/api/files', '/api/documents/annexe?lang=fr'];

describe('who may ask', () => {
  it('shows nothing to a request that names nobody, and says as much to a wrong token as to an old one', async () => {
    await start();
    const good = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'old', days: 1 });
    const revoked = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'gone', days: 30 });
    await tokens.revoke(revoked.issued.id);
    clock += 25 * HOUR;
    const wrong = `${good.token.slice(0, -3)}abc`;
    const never = `balise_${'0'.repeat(12)}_${'A'.repeat(43)}`;
    for (const path of DATA_ROUTES) {
      for (const token of [undefined, good.token, revoked.token, wrong, never, 'nonsense']) {
        const heard = await ask(path, token === undefined ? {} : { token });
        expect([path, token, heard.status, heard.text]).toEqual([path, token, 401, '{"error":"who-is-asking"}']);
      }
    }
  });

  it('keeps reading and adding apart', async () => {
    await start();
    const { push } = await elsewhere(SEXTANT, 842_000);
    const ingest = await tokenFor(SEXTANT, 'ingest');
    const read = await tokenFor(SEXTANT, 'read');
    expect((await ask('/api/register', { method: 'POST', token: read, body: push() })).status).toBe(403);
    expect((await ask('/api/files/balise.yml', { method: 'PUT', token: read, body: CONFIG })).status).toBe(403);
    expect((await ask('/api/register', { method: 'POST', token: ingest, body: push() })).status).toBe(200);
    for (const path of DATA_ROUTES.slice(1)) expect((await ask(path, { token: ingest })).status).toBe(403);
    // it learns where the register ends, which it needs to go on from there, and nothing else.
    const { json } = await ask('/api/register', { token: ingest });
    expect(Object.keys(json)).toEqual(['organization', 'head']);
  });

  it('gives a page a cookie for a token, which its scripts cannot see and which dies with the token', async () => {
    await start();
    const { token, issued } = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'page', days: 30 });
    const opened = await ask('/api/session', { method: 'POST', body: { token } });
    const [cookie] = opened.headers['set-cookie']!;
    expect(cookie).toMatch(/; HttpOnly; SameSite=Strict; /);
    expect(cookie).not.toContain(token.slice(20));
    const headers = { cookie: cookie!.split(';')[0]! };
    expect((await ask('/api/register', { headers })).json).toMatchObject({ organization: SEXTANT });
    expect((await ask('/api/session', { headers })).json).toMatchObject({ organization: SEXTANT });

    await tokens.revoke(issued.id);
    expect((await ask('/api/register', { headers })).status).toBe(401);
    expect((await ask('/api/session', { headers })).json).toMatchObject({ organization: null });
  });

  it('opens no page with a token that may only add, and a cookie never adds', async () => {
    await start();
    expect((await ask('/api/session', { method: 'POST', body: { token: await tokenFor(SEXTANT, 'ingest') } })).status).toBe(401);
    const both = await ask('/api/session', { method: 'POST', body: { token: await tokenFor(SEXTANT, 'ingest', 'read') } });
    const headers = { cookie: both.headers['set-cookie']![0]!.split(';')[0]! };
    const { push } = await elsewhere(SEXTANT, 842_000);
    expect((await ask('/api/register', { method: 'POST', headers, body: push() })).status).toBe(403);
    const closed = await ask('/api/session', { method: 'DELETE', headers });
    expect([closed.status, closed.headers['content-length'], closed.headers['transfer-encoding']]).toEqual([204, undefined, undefined]);
    expect((await ask('/api/register', { headers })).status).toBe(401);
  });

  it('ends the oldest session of a token that opens too many, and those of nobody else', async () => {
    // from different addresses: one alone would be slowed down long before.
    await start({ proxy: '127.0.0.1' });
    const [busy, quiet] = [await tokenFor(SEXTANT, 'read'), await tokenFor(BOUSSOLE, 'read')];
    let visitor = 0;
    const open = async (token: string) => {
      const from = { 'x-forwarded-for': `203.0.113.${(visitor += 1)}` };
      const { headers } = await ask('/api/session', { method: 'POST', body: { token }, headers: from });
      return { cookie: headers['set-cookie']![0]!.split(';')[0]! };
    };
    const isOpen = async (headers: Record<string, string>) => (await ask('/api/register', { headers })).status === 200;
    const other = await open(quiet);
    const cookies = [];
    for (let index = 0; index < 21; index += 1) cookies.push(await open(busy));
    expect(await Promise.all([other, cookies[0]!, cookies[1]!, cookies[20]!].map(isOpen))).toEqual([true, false, true, true]);
  });

  it('slows down whoever keeps guessing', async () => {
    await start();
    const statuses: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      statuses.push((await ask('/api/session', { method: 'POST', body: { token: 'balise_guess' } })).status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
    const last = await ask('/api/session', { method: 'POST', body: { token: 'balise_guess' } });
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('one organisation and another', () => {
  let sextant: string;
  let boussole: string;
  let theirs: Awaited<ReturnType<typeof elsewhere>>;
  beforeEach(async () => {
    await start();
    sextant = await tokenFor(SEXTANT, 'ingest', 'read');
    boussole = await tokenFor(BOUSSOLE, 'ingest', 'read');
    const ours = await elsewhere(SEXTANT, 842_000);
    theirs = await elsewhere(BOUSSOLE, 311_000);
    for (const [token, { push }, supplier] of [[sextant, ours, 'Atelier Sextant'], [boussole, theirs, 'Atelier Boussole']] as const) {
      expect((await ask('/api/register', { method: 'POST', token, body: push() })).status).toBe(200);
      expect((await ask('/api/files/balise.yml', { method: 'PUT', token, body: CONFIG })).status).toBe(204);
      expect((await ask('/api/files/dossier.yml', { method: 'PUT', token, body: dossierOf(supplier) })).status).toBe(204);
    }
  });

  it('each read their own register, however they ask', async () => {
    const asked = [
      await ask('/api/register', { token: sextant }),
      await ask(`/api/register?organization=${BOUSSOLE}`, { token: sextant }),
      await ask('/api/register', { token: sextant, headers: { 'x-organization': BOUSSOLE, cookie: `organization=${BOUSSOLE}` } }),
    ];
    for (const { status, text } of asked) {
      expect(status).toBe(200);
      expect(text).toContain(SEXTANT);
      expect(text).not.toContain(BOUSSOLE);
    }
  });

  it('a capture of one is not there for the other, even by its digest', async () => {
    const [digest] = theirs.register.captures.keys();
    expect((await ask(`/api/captures/${digest}`, { token: boussole })).status).toBe(200);
    expect((await ask(`/api/captures/${digest}`, { token: sextant })).status).toBe(404);
  });

  it('files and documents are those of whoever asks', async () => {
    expect((await ask('/api/files', { token: sextant })).text).not.toContain('Boussole');
    const annexe = await ask('/api/documents/annexe?lang=fr', { token: sextant });
    expect(annexe.text).toContain('Atelier Sextant');
    expect(annexe.text).not.toContain('Boussole');
    expect(annexe.text).not.toContain(BOUSSOLE);
  });

  it('nobody adds to the register of another', async () => {
    const more = await elsewhere(BOUSSOLE, 311_000, 3);
    const refused = await ask('/api/register', { method: 'POST', token: sextant, body: more.push(more.entries.slice(2)) });
    expect([refused.status, refused.json.error]).toEqual([403, 'not-yours']);
    expect(await registerOf(BOUSSOLE).read(BOUSSOLE)).toHaveLength(2);
  });
});

describe('a push', () => {
  let token: string;
  beforeEach(async () => {
    await start();
    token = await tokenFor(SEXTANT, 'ingest', 'read');
  });
  const push = (body: unknown) => ask('/api/register', { method: 'POST', token, body });
  const kept = () => registerOf(SEXTANT).read(SEXTANT);
  const captures = () => readdir(join(placeOf(SEXTANT), '.balise', 'captures')).catch(() => []);

  it('goes on from where the register ends, and arrives as it was written', async () => {
    const own = await elsewhere(SEXTANT, 842_000, 3);
    // sent with the captures of all three sessions, and only its own five are kept.
    expect((await push(own.push(own.entries.slice(0, 1)))).status).toBe(200);
    expect(await captures()).toHaveLength(5);
    const heard = await push(own.push(own.entries.slice(1)));
    expect(heard.json).toEqual({ head: { sequence: 2, entryHash: own.entries[2]!.entryHash } });
    expect(await kept()).toEqual(own.entries);
    expect((await ask('/api/register?after=1', { token })).json).toMatchObject({ entries: [{ sequence: 2 }] });
  });

  it('is told where the register ends when it goes on from anywhere else', async () => {
    const own = await elsewhere(SEXTANT, 842_000, 3);
    const rewritten = await elsewhere(SEXTANT, 611_000, 3);
    await push(own.push(own.entries.slice(0, 2)));
    const head = { sequence: 1, entryHash: own.entries[1]!.entryHash };
    for (const body of [own.push(own.entries.slice(0, 2)), rewritten.push(rewritten.entries.slice(2)), rewritten.push()]) {
      const heard = await push(body);
      expect([heard.status, heard.json]).toEqual([409, { error: 'other-head', head }]);
    }
    expect(await kept()).toHaveLength(2);
  });

  it('from two machines at once: one goes on, and the other is told so when it asks again', async () => {
    const both = [await elsewhere(SEXTANT, 842_000, 1), await elsewhere(SEXTANT, 611_000, 1)];
    const first = await Promise.all(both.map((one) => push(one.push())));
    expect(first.map(({ status }) => status).sort()).toEqual([200, 429]);
    const late = both[first.findIndex(({ status }) => status === 429)]!;
    expect((await push(late.push())).status).toBe(409);
    expect(await kept()).toHaveLength(1);
  });

  it('writes nothing when a figure is not the one its capture gives, and names it', async () => {
    const own = await elsewhere(SEXTANT, 842_000, 1);
    const [digest] = own.register.captures.keys();
    const lighter = structuredClone(own.register.captures.get(digest!)!);
    lighter.resources[0]!.transferredBytes = 12;
    const altered = await push({ ...own.push(), captures: { ...own.push().captures, [digest!]: lighter } });
    expect([altered.status, altered.json]).toMatchObject([422, { findings: [{ check: 'capture-altered', sequence: 0, run: 1 }] }]);

    const missing = await push({ ...own.push(), captures: {} });
    expect(missing.status).toBe(422);
    expect(missing.text).toContain('capture-missing');

    const entry = structuredClone(own.entries[0]!) as LedgerEntry & { payload: { runs: { values: { value: number }[] }[] } };
    entry.payload.runs[0]!.values[0]!.value = 12;
    expect((await push(own.push([entry]))).text).toContain('payload-hash-mismatch');

    expect(await kept()).toEqual([]);
    expect(await captures()).toEqual([]);
  });

  it('says it is not a push when it is something else, and stops reading what is too large', async () => {
    expect((await push({ entries: [] })).status).toBe(422);
    expect((await push('{"entries":')).status).toBe(400);
    expect((await ask('/api/register', { method: 'POST', token, body: 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(415);
    expect((await ask('/api/files/balise.yml', { method: 'PUT', token, body: '#'.repeat(256_001) })).status).toBe(413);
    // without a length to believe, it counts.
    expect((await ask('/api/files/balise.yml', { method: 'PUT', token, body: '#'.repeat(256_001), headers: { 'transfer-encoding': 'chunked' } })).status).toBe(413);
  });
});

describe('what is in memory at the same time', () => {
  /** a push that has begun and does not go on. */
  const half = (token: string) =>
    new Promise<{ answered: Promise<Heard>; leave: () => void }>((resolve) => {
      const sent = httpRequest({
        ...{ host: '127.0.0.1', port: server.port, path: '/api/register', method: 'POST' },
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': '30000000' },
      });
      const answered = new Promise<Heard>((answer, reject) => {
        sent.on('error', reject);
        sent.on('response', async (response) => {
          const chunks: Buffer[] = [];
          for await (const chunk of response) chunks.push(chunk as Buffer);
          const text = Buffer.concat(chunks).toString('utf8');
          answer({ status: response.statusCode!, headers: response.headers, text, json: JSON.parse(text) });
        });
      });
      answered.catch(() => {});
      sent.write('{"entries":[', () => resolve({ answered, leave: () => sent.destroy() }));
    });
  /** what a push is told: that there is no place for it, or that it is none. */
  const told = async (token: string) => (await ask('/api/register', { method: 'POST', token, body: {} })).json.error;

  it('is one push of an organisation, and whoever comes on top is told before the rest is read', async () => {
    await start();
    const [sextant, second, boussole] = [await tokenFor(SEXTANT, 'ingest'), await tokenFor(SEXTANT, 'ingest'), await tokenFor(BOUSSOLE, 'ingest')];
    const first = await half(sextant);
    await vi.waitFor(async () => expect(await told(second)).toBe('busy'));
    const refused = await (await half(second)).answered;
    expect([refused.status, refused.json.error, refused.headers['retry-after']]).toEqual([429, 'busy', '2']);
    expect(await told(boussole)).toBe('not-a-push');
    // it never arrives, and its place is free again.
    first.leave();
    await vi.waitFor(async () => expect(await told(second)).toBe('not-a-push'));
    expect(lines.filter((line) => line.startsWith('!'))).toEqual([]);
  });

  it('is four pushes in all', async () => {
    await start();
    const all: string[] = [];
    for (const name of ['a', 'b', 'c', 'd', 'e'] as OrganizationId[]) all.push(await tokenFor(name, 'ingest'));
    const begun = await Promise.all(all.slice(0, 4).map(half));
    await vi.waitFor(async () => expect(await told(all[4]!)).toBe('busy'));
    begun[0]!.leave();
    await vi.waitFor(async () => expect(await told(all[4]!)).toBe('not-a-push'));
  });

  it('is what four of an organisation read, while the others of it wait and other organisations do not', async () => {
    let inside = 0;
    let most = 0;
    let open = () => {};
    const door = new Promise<void>((resolve) => (open = resolve));
    const slow = (organization: OrganizationId) => {
      const holding = data.holdingOf(organization);
      const read: typeof holding.register.read = async (...asked) => {
        most = Math.max(most, (inside += 1));
        if (organization === SEXTANT) await door;
        inside -= 1;
        return holding.register.read(...asked);
      };
      return { ...holding, register: { ...holding.register, read } };
    };
    await start({ holdingOf: slow });
    const [sextant, boussole] = [await tokenFor(SEXTANT, 'read'), await tokenFor(BOUSSOLE, 'read')];
    const asked = Array.from({ length: 4 }, () => ask('/api/register', { token: sextant }));
    await vi.waitFor(() => expect(inside).toBe(4));
    // four that wait and go away again, and take no place with them.
    const gone = Array.from({ length: 4 }, () =>
      httpRequest({ host: '127.0.0.1', port: server.port, path: '/api/register', headers: { authorization: `Bearer ${sextant}` } }),
    );
    for (const one of gone) one.on('error', () => {}).end();
    asked.push(...Array.from({ length: 5 }, () => ask('/api/register', { token: sextant })));
    expect((await ask('/api/register', { token: boussole })).status).toBe(200);
    for (const one of gone) one.destroy();
    open();
    expect((await Promise.all(asked)).map(({ status }) => status)).toEqual(Array(9).fill(200));
    expect(most).toBeLessThanOrEqual(5);
    const again = await Promise.all(Array.from({ length: 5 }, () => ask('/api/register', { token: sextant })));
    expect(again.map(({ status }) => status)).toEqual(Array(5).fill(200));
  });

  it('is one answer for each connection: what is asked before it is out ends the connection', async () => {
    await start();
    const socket = connect(server.port, '127.0.0.1');
    const heard: Buffer[] = [];
    socket.on('data', (chunk) => heard.push(chunk));
    socket.on('error', () => {});
    const over = new Promise((resolve) => socket.once('close', resolve));
    const one = `GET /api/session HTTP/1.1\r\nhost: 127.0.0.1:${server.port}\r\n\r\n`;
    socket.write(one.repeat(50));
    await over;
    expect(Buffer.concat(heard).toString('utf8').match(/HTTP\/1\.1/g)?.length ?? 0).toBeLessThan(2);
  });
});

describe('the files people fill in', () => {
  it('are the three there are, and only when they can be read', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'ingest', 'read');
    const put = (name: string, body: string) => ask(`/api/files/${name}`, { method: 'PUT', token, body });
    await mkdir(placeOf(SEXTANT), { recursive: true });
    expect((await put('dossier.yml', dossierOf('Atelier Sextant'))).json).toEqual({ error: 'unreadable' });
    expect((await put('balise.yml', 'version: 1')).json).toEqual({ error: 'unreadable' });
    expect((await put('balise.yml', CONFIG)).status).toBe(204);
    expect((await put('dossier.yml', dossierOf('Atelier Sextant'))).status).toBe(204);
    for (const name of ['register.ndjson', 'tokens.json', '..%2f..%2ftokens.json', '../../tokens.json', 'balise.yml%00']) {
      expect((await put(name, CONFIG)).status, name).toBeGreaterThanOrEqual(404);
    }
    expect((await readdir(placeOf(SEXTANT))).sort()).toEqual(['balise.yml', 'dossier.yml']);
    expect((await ask('/api/files', { token })).json).toEqual({ 'balise.yml': CONFIG, 'dossier.yml': dossierOf('Atelier Sextant'), 'reponses.yml': null });
  });
});

describe('a document', () => {
  it('is drawn from the register, holds when it is checked, and can do nothing in the page that shows it', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'ingest', 'read');
    expect((await ask('/api/documents/annexe?lang=fr', { token })).json).toEqual({ error: 'files-missing', file: 'balise.yml' });
    await ask('/api/register', { method: 'POST', token, body: (await elsewhere(SEXTANT, 842_000)).push() });
    await ask('/api/files/balise.yml', { method: 'PUT', token, body: CONFIG });
    await ask('/api/files/dossier.yml', { method: 'PUT', token, body: dossierOf('Atelier Sextant') });

    const { status, headers, text } = await ask('/api/documents/rapport?lang=en&from=2026-08-01&to=2026-08-31', { token });
    expect(status).toBe(200);
    expect(headers['content-security-policy']).toMatch(/default-src 'none'.*; sandbox$/);
    expect(holds(await checkHtml(text, await packagedFonts()))).toBe(true);
    for (const path of ['facture?lang=fr', 'annexe?lang=de', 'rapport?lang=fr', 'rapport?lang=fr&from=2026-08-31&to=nonsense']) {
      expect((await ask(`/api/documents/${path}`, { token })).json, path).toEqual({ error: 'not-a-document' });
    }
    // the first of september has begun, and not ended.
    for (const [days, wrong] of [['from=2026-08-31&to=2026-08-01', 'backwards'], ['from=2026-08-01&to=2026-09-02', 'ahead']]) {
      expect((await ask(`/api/documents/rapport?lang=fr&${days}`, { token })).json).toEqual({ error: 'not-a-period', wrong });
    }
  });

  it('says what one of the files lacks for it, in the language it was asked for in', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'ingest', 'read');
    await ask('/api/register', { method: 'POST', token, body: (await elsewhere(SEXTANT, 842_000)).push() });
    await ask('/api/files/balise.yml', { method: 'PUT', token, body: CONFIG });
    await ask('/api/files/dossier.yml', { method: 'PUT', token, body: dossierOf('Atelier Sextant') });
    const { status, json } = await ask('/api/documents/declaration?lang=fr', { token });
    expect([status, json]).toMatchObject([409, { error: 'unreadable', file: 'dossier.yml', issues: [{ line: 1, message: expect.stringMatching(/déclaration/) }] }]);
  });
});

describe('what every answer carries', () => {
  it('names what a page of ours may do, whatever was asked and however it went', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'read');
    const answers = [
      await ask('/'),
      await ask('/assets/index-abc.js'),
      await ask('/api/session'),
      await ask('/api/register', { token }),
      await ask('/api/register'),
      await ask('/api/nothing'),
      await ask('/api/register', { method: 'PATCH', token }),
    ];
    for (const { headers } of answers) {
      expect(headers['content-security-policy']).toContain("default-src 'none'");
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers).toMatchObject({
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-resource-policy': 'same-origin',
      });
      expect(headers).not.toHaveProperty('access-control-allow-origin');
      expect(headers).not.toHaveProperty('x-powered-by');
    }
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 401, 404, 405]);
    expect(answers.map(({ headers }) => headers['cache-control'])).toEqual([
      'no-cache',
      'public, max-age=31536000, immutable',
      ...Array<string>(5).fill('no-store'),
    ]);
  });

  it('is for this machine and the public name, and not for a name somebody pointed here', async () => {
    await start({ publicUrl: new URL('https://balise.sextant.example') });
    expect((await ask('/', { headers: { host: 'balise.sextant.example' } })).headers['strict-transport-security']).toBe('max-age=31536000');
    expect((await ask('/', { headers: { host: `localhost:${server.port}` } })).status).toBe(200);
    for (const host of ['rebind.example', `rebind.example:${server.port}`, 'balise.sextant.example.evil.example']) {
      expect((await ask('/', { headers: { host } })).status).toBe(421);
    }
    const { token } = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'page', days: 30 });
    const opened = await ask('/api/session', { method: 'POST', body: { token } });
    expect(opened.headers['set-cookie']![0]).toMatch(/^__Host-balise=.*; Path=\/; .*; Secure$/);
  });

  it('is not for a page of another site', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'read');
    const strangers: Record<string, string>[] = [
      ...['cross-site', 'same-site'].map((site) => ({ 'sec-fetch-site': site })),
      ...['https://autre.example', 'null'].map((origin) => ({ origin })),
    ];
    for (const headers of strangers) expect((await ask('/api/register', { token, headers })).status).toBe(403);
    const own = { origin: `http://127.0.0.1:${server.port}`, 'sec-fetch-site': 'same-origin' };
    expect((await ask('/api/register', { token, headers: own })).status).toBe(200);
  });

  it('says nothing about what went wrong inside, and writes no query down', async () => {
    await start();
    const token = await tokenFor(SEXTANT, 'read');
    await mkdir(join(placeOf(SEXTANT), '.balise'), { recursive: true });
    await writeFile(join(placeOf(SEXTANT), '.balise', 'register.ndjson'), 'not json\n');
    const heard = await ask('/api/register?after=0&token=oops', { token });
    expect([heard.status, heard.text]).toEqual([500, '{"error":"failed"}']);
    expect(lines.join('\n')).toContain('register.ndjson is not json');
    expect(lines.join('\n')).toMatch(/GET \/api\/register 500 \d+ ms/);
    expect(lines.join('\n')).not.toContain('oops');
    expect(lines.join('\n')).not.toContain(token);
  });

  it('writes a line of the log for each request, whatever is in its path', async () => {
    await start();
    // eight-bit control characters, a line separator and a turn of the text to the left, sent as they are.
    const path = '/api/\u009b2J\u0085\u2028GET /api/ok 200\u202e';
    const socket = connect(server.port, '127.0.0.1');
    socket.write(Buffer.from(`GET ${path.replaceAll(' ', '\t')} HTTP/1.1\r\nhost: 127.0.0.1:${server.port}\r\nconnection: close\r\n\r\n`));
    await new Promise((resolve) => socket.on('close', resolve).resume());
    await ask('/api/session');
    expect(lines.join('')).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(lines.at(-1)).toMatch(/^GET \/api\/session 200 /);
  });
});

describe('who a request counts as', () => {
  const publicUrl = new URL('https://balise.sextant.example');
  const guess = async (claimed: string) =>
    (await ask('/api/session', { method: 'POST', body: { token: 'guess' }, headers: { 'x-forwarded-for': claimed } })).status;
  const tenGuesses = async (claimed: (index: number) => string) => {
    for (let index = 0; index < 10; index += 1) expect(await guess(claimed(index))).toBe(401);
  };

  it.each([
    ['with no web server in front', {}],
    ['behind one that was not named', { publicUrl }],
    ['named after another machine', { publicUrl, proxy: '10.9.9.9' }],
  ])('is no matter of what it says itself: %s', async (_, options) => {
    await start(options);
    await tenGuesses((index) => `198.51.100.${index}`);
    expect(await guess('198.51.100.99')).toBe(429);
  });

  it('is what the web server that was named saw, and not what the visitor wrote in front of it', async () => {
    await start({ publicUrl, proxy: '127.0.0.1' });
    await tenGuesses((index) => `10.0.0.${index}, 198.51.100.1`);
    expect(await guess('10.0.0.99, 198.51.100.1')).toBe(429);
    expect(await guess('198.51.100.2, ::ffff:198.51.100.1')).toBe(429);
    expect(await guess('198.51.100.1, 198.51.100.2')).toBe(401);
    // something else than an address is nobody in particular, and nobody in particular is one visitor.
    await tenGuesses((index) => `198.51.100.${index}, unknown`);
    expect(await guess('')).toBe(429);
  });
});

describe('the app', () => {
  it('answers with itself for every page it has, and with no file it was not given', async () => {
    await writeFile(join(folder, 'secret.txt'), 'not for you');
    await start();
    const index = await readFile(join(folder, 'app', 'index.html'), 'utf8');
    for (const path of ['/', '/runs', '/../secret.txt', '/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt', '//secret.txt', '/tokens.json']) {
      const { status, text } = await ask(path);
      expect([path, status, text]).toEqual([path, 200, index]);
    }
    expect((await ask('/', { method: 'POST', body: {} })).status).toBe(405);
    const packed = await ask('/', { headers: { 'accept-encoding': 'gzip' } });
    expect(packed.headers['content-encoding']).toBe('gzip');
  });
});
