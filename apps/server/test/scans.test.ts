import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packagedFonts } from '@balise/documents/fonts';
import { captureOf } from '@balise/evidence/testing';
import { buildFingerprint } from '@balise/measure-core';
import type { Scan } from '@balise/runner';
import { openData } from '../src/data.js';
import { Problem } from '../src/http.js';
import { openScans, type ScanReport, type Scans, type ScansOptions, type Visit } from '../src/scans.js';
import { startServer, type RunningServer } from '../src/server.js';

/** scans nobody runs: each ends when the test says so. */
function visits() {
  const seen: string[] = [];
  const endings: ((ending: Scan | Error) => void)[] = [];
  const visit: Visit = (url, { signal, onRefusals }) => {
    seen.push(url.href);
    onRefusals?.([
      { host: 'intranet.example', port: 80, reason: 'private-address' },
      { host: 'nobody.example', port: 443, reason: 'unknown-name' },
      { host: '\u001b[2J\r\nGET /api/register 200', port: 443, reason: 'unknown-name' },
    ]);
    return new Promise<Scan>((resolve, reject) => {
      endings.push((ending) => (ending instanceof Error ? reject(ending) : resolve(ending)));
      signal?.addEventListener('abort', () => reject(signal.reason as Error));
    });
  };
  return { seen, visit, end: (ending: Scan | Error = NOTHING) => endings.shift()!(ending) };
}

const NOTHING: Scan = {
  measurement: {
    ...{ startedAt: '2026-09-01T08:00:00.000Z', finishedAt: '2026-09-01T08:01:00.000Z', requestedRuns: 3, runs: [] },
    failures: [{ run: 1, message: 'there was no time left' }],
  },
  refusals: [
    { host: 'intranet.example', port: 80, reason: 'unreachable' },
    { host: 'intranet.example', port: 443, reason: 'unreachable' },
    { host: 'nobody.example', port: 443, reason: 'unreachable' },
    { host: 'mail.example', port: 25, reason: 'port' },
    { host: '', port: 0, reason: 'too-slow' },
  ],
};

const DAY = 86_400_000;
let clock: number;
let lines: string[];
let scans: Scans;
beforeEach(() => {
  clock = Date.parse('2026-09-01T08:00:00.000Z');
  lines = [];
});
afterEach(async () => {
  await scans.close();
  vi.useRealTimers();
});

const open = (visit: Visit, more: Partial<ScansOptions> = {}) =>
  (scans = openScans({ tool: 'test', visit, mostADay: 100, now: () => clock, log: (line) => lines.push(line), ...more }));

/** everybody who asks is somebody else, unless they say who they are. */
let strangers = 0;
const ask = (typed: string, asker = `stranger ${(strangers += 1)}`): string => {
  try {
    return scans.ask(typed, asker).id;
  } catch (error) {
    if (error instanceof Problem) return error.code;
    throw error;
  }
};
const stateOf = (id: string) => {
  const found = scans.read(id);
  return found === null ? 'gone' : 'plain' in found ? 'done' : found.state;
};
const reportOf = (id: string): ScanReport => {
  const found = scans.read(id);
  if (found === null || !('plain' in found)) throw new Error(`there is no report of ${id}`);
  return JSON.parse(found.plain.toString('utf8')) as ScanReport;
};
const ID = /^[0-9a-f]{32}$/;

describe('scans', () => {
  it('take turns, and say how many are ahead', async () => {
    const { visit, seen, end } = visits();
    open(visit);
    const [first, second, third] = ['un.example', 'deux.example', 'trois.example'].map((address) => ask(address));
    await vi.waitFor(() => expect(scans.read(first!)).toEqual({ state: 'running', finished: 0, of: 3 }));
    expect([scans.read(second!), scans.read(third!)]).toEqual([
      { state: 'waiting', ahead: 0 },
      { state: 'waiting', ahead: 1 },
    ]);
    expect(seen).toEqual(['https://un.example/']);
    end(new Error('the browser is gone'));
    await vi.waitFor(() => expect(stateOf(second!)).toBe('running'));
    expect(scans.read(first!)).toEqual({ state: 'failed' });
    expect(scans.read('0'.repeat(32))).toBeNull();
  });

  it('are nobody else’s business: an address asked for twice is two scans, and neither tells of the other', async () => {
    const { visit, seen } = visits();
    open(visit);
    const [first, second] = [ask('un.example'), ask('https://un.example/#ici')];
    expect(second).toMatch(ID);
    expect(second).not.toBe(first);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(scans.read(second)).toEqual({ state: 'waiting', ahead: 0 });
    expect(scans.forget(second)).toBe(true);
    expect(stateOf(first)).toBe('running');
  });

  it('are few at a time, however many ask, and whoever is one too many hears when to come back', async () => {
    const { visit, seen } = visits();
    open(visit);
    expect(ask('un.example')).toMatch(ID);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    for (const site of ['deux', 'trois', 'quatre', 'cinq', 'six']) expect(ask(`${site}.example`)).toMatch(ID);
    expect(ask('sept.example', 'late')).toBe('too-many-waiting');
    expect(() => scans.ask('sept.example', 'late')).toThrow(expect.objectContaining({ status: 503, detail: { wait: 60 } }));
  });

  it('are three for one address, then one every ten minutes, and cost nothing when they cannot be', async () => {
    const { visit, seen, end } = visits();
    open(visit, { mostADay: 4 });
    for (let index = 0; index < 5; index += 1) expect(ask('http://127.0.0.1/', 'one')).toBe('not-an-address');
    for (const site of ['un', 'deux', 'trois']) expect(ask(`${site}.example`, 'one')).toMatch(ID);
    expect(() => scans.ask('quatre.example', 'one')).toThrow(expect.objectContaining({ code: 'too-often', status: 429, detail: { wait: 600 } }));
    expect(ask('quatre.example', 'another')).toMatch(ID);
    for (let index = 0; index < 4; index += 1) {
      await vi.waitFor(() => expect(seen).toHaveLength(index + 1));
      end();
    }
    clock += 600_000;
    // the day is over for everybody, and that is said before anybody loses a turn.
    expect([ask('cinq.example', 'one'), ask('cinq.example', 'one')]).toEqual(['enough-for-today', 'enough-for-today']);
    clock += DAY;
    expect(ask('cinq.example', 'one')).toMatch(ID);
  });

  it('are so many a day for everybody together, and begin again at midnight', async () => {
    const { visit, seen, end } = visits();
    open(visit, { mostADay: 2 });
    for (const site of ['un', 'deux']) {
      ask(`${site}.example`);
      await vi.waitFor(() => expect(seen.at(-1)).toContain(site));
      end();
    }
    expect(() => scans.ask('trois.example', 'x')).toThrow(expect.objectContaining({ code: 'enough-for-today', status: 503, detail: { wait: 16 * 3_600 } }));
    clock += 16 * 3_600_000;
    expect(ask('trois.example')).toMatch(ID);
  });

  it('do not open one site over and over, whoever asks', async () => {
    const { visit, end, seen } = visits();
    open(visit);
    for (let page = 0; page < 5; page += 1) {
      expect(ask(`un.example/${page}`)).toMatch(ID);
      await vi.waitFor(() => expect(seen).toHaveLength(page + 1));
      end();
    }
    expect(ask('un.example/5')).toBe('visited-enough');
    expect(ask('deux.example')).toMatch(ID);
  });

  it('can be taken back while they wait, while they run, and once they are done', async () => {
    const { visit, seen, end } = visits();
    open(visit);
    const [first, second, third] = ['un.example', 'deux.example', 'trois.example'].map((address) => ask(address));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(scans.forget(second!)).toBe(true);
    expect(scans.read(third!)).toEqual({ state: 'waiting', ahead: 0 });
    expect(scans.forget(first!)).toBe(true);
    await vi.waitFor(() => expect(seen).toEqual(['https://un.example/', 'https://trois.example/']));
    // the first of the two that were begun is the one that was stopped.
    end();
    end();
    await vi.waitFor(() => expect(stateOf(third!)).toBe('done'));
    expect(scans.forget(third!)).toBe(true);
    expect([first, second, third].map((id) => stateOf(id!))).toEqual(['gone', 'gone', 'gone']);
    expect(scans.forget(third!)).toBe(false);
    // stopping one is no failure to look into.
    expect(lines.filter((line) => line.includes('failed'))).toEqual([]);
  });

  it('are forgotten when the page says so, and never more than fifty are kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const done: Visit = () => Promise.resolve(NOTHING);
    open(done);
    const ids: string[] = [];
    for (let index = 0; index < 52; index += 1) {
      ids.push(ask(`site-${index}.example`));
      await vi.waitFor(() => expect(stateOf(ids.at(-1)!)).toBe('done'));
    }
    expect(ids.map(stateOf)).toEqual(['gone', 'gone', ...Array(50).fill('done')]);
    vi.advanceTimersByTime((scans.keptMinutes - 1) * 60_000);
    expect(stateOf(ids[51]!)).toBe('done');
    vi.advanceTimersByTime(60_000);
    expect(ids.filter((id) => stateOf(id) !== 'gone')).toEqual([]);
  });

  it('say what was refused, and only in the log why, on a line of its own', async () => {
    const { visit, end } = visits();
    open(visit);
    const id = ask('un.example');
    await vi.waitFor(() => expect(stateOf(id)).toBe('running'));
    end();
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
    expect(reportOf(id)).toMatchObject({
      session: { scenario: { url: 'https://un.example/' }, runs: [], failures: NOTHING.measurement.failures },
      refused: [
        { host: 'intranet.example', reason: 'unreachable' },
        { host: 'nobody.example', reason: 'unreachable' },
        { host: 'mail.example', reason: 'port' },
        { host: '', reason: 'too-slow' },
      ],
    });
    expect(JSON.stringify(reportOf(id))).not.toMatch(/private|unknown/);
    const name = `scan ${id.slice(0, 8)}`;
    expect(lines).toEqual([
      `${name}: private-address intranet.example:80`,
      `${name}: unknown-name nobody.example:443`,
      `${name}: unknown-name \\u{1b}[2J\\u{d}\\u{a}GET /api/register 200:443`,
    ]);
  });

  it('end with the server, and none begins after it', async () => {
    const { visit, seen } = visits();
    open(visit);
    for (const site of ['un', 'deux', 'trois']) ask(`${site}.example`);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    await scans.close();
    expect(seen).toHaveLength(1);
  });
});

describe('scans over http', () => {
  let folder: string;
  let server: RunningServer;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'balise-scans-'));
  });
  afterEach(async () => {
    await server.close();
    await rm(folder, { recursive: true, force: true });
  });
  const start = async (offered: Scans | null, proxy?: string) => {
    server = await startServer(
      {
        ...(await openData(join(folder, 'data'))),
        ...{ fonts: await packagedFonts(), tool: 'test', log: (line: string) => lines.push(line) },
        ...(offered === null ? {} : { scans: offered }),
        ...(proxy === undefined ? {} : { proxy }),
      },
      { host: '127.0.0.1', port: 0 },
    );
  };
  const send = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${server.port}${path}`, init);
  const post = (address: string, headers: Record<string, string> = {}) =>
    send('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ address }) });

  const HOSTILE = 'https://un.example/%3Cscript%3Ealert(1)%3C/script%3E"><img src=x onerror=alert(1)>';
  const found = (): Scan => {
    const capture = captureOf({ bytes: 10_000 });
    capture.resources.push({ ...capture.resources[0]!, url: HOSTILE });
    const fingerprint = buildFingerprint({ browserBuild: '141.0.7390.37', throttleProfile: 'mobile-4g' });
    return { measurement: { ...NOTHING.measurement, failures: [], runs: Array.from({ length: 3 }, () => ({ capture, fingerprint })) }, refusals: [] };
  };

  it('are not there until whoever runs the server says so', async () => {
    open(visits().visit);
    await start(null);
    expect((await post('un.example')).status).toBe(404);
    expect(await (await send('/api/session')).json()).toEqual({ organization: null, scans: null });
  });

  it('say nothing of who asked, in the report or in the log', async () => {
    open(() => Promise.resolve(found()));
    await start(scans, '127.0.0.1');
    const visitor = { 'x-forwarded-for': '203.0.113.77', 'user-agent': 'Netscape 4', 'accept-language': 'br-FR', cookie: 'who=yann' };
    const { id } = (await (await post('un.example', visitor)).json()) as { id: string };
    let report = '';
    await vi.waitFor(async () => {
      report = await (await send(`/api/scans/${id}`)).text();
      expect(report).toContain('"state":"done"');
    });
    for (const text of [report, lines.join('\n')]) expect(text).not.toMatch(/203\.0\.113|Netscape|br-FR|yann/);
    // the number opens the scan, so the log does not have it.
    expect(lines.join('\n')).not.toContain(id);
    expect(lines.join('\n')).toContain(id.slice(0, 8));
  });

  it('hand out what a page wrote as data, and as nothing a browser would run', async () => {
    open(() => Promise.resolve(found()));
    await start(scans);
    const { id } = (await (await post('un.example')).json()) as { id: string };
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
    const answer = await send(`/api/scans/${id}`);
    expect(answer.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
    const [capture] = Object.values(((await answer.json()) as ScanReport).captures);
    expect(capture!.resources.at(-1)!.url).toBe(HOSTILE);
    // read by many at once it is still in memory once, packed as well as plain.
    const kept = scans.read(id) as { plain: Buffer; packed: Buffer };
    expect(scans.read(id)).toBe(kept);
    expect(gunzipSync(kept.packed).equals(kept.plain)).toBe(true);
  });

  it('are deleted by whoever has the number, and then there is nothing to read', async () => {
    open(visits().visit);
    await start(scans);
    const { id } = (await (await post('un.example')).json()) as { id: string };
    expect((await send(`/api/scans/${id}`)).status).toBe(200);
    expect((await send(`/api/scans/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await send(`/api/scans/${id}`)).status).toBe(404);
    expect((await send(`/api/scans/${id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await send(`/api/scans/${'0'.repeat(32)}`)).status).toBe(404);
  });

  it('are limited for the address that asks, whatever address it writes into a header', async () => {
    open(visits().visit);
    await start(scans);
    const statuses: number[] = [];
    for (const last of [1, 2, 3, 4]) statuses.push((await post(`site-${last}.example`, { 'x-forwarded-for': `203.0.113.${last}` })).status);
    expect(statuses).toEqual([202, 202, 202, 429]);
  });

  it('are limited for the address a named web server saw, and not for the one in front of it', async () => {
    open(visits().visit);
    await start(scans, '127.0.0.1');
    const from = async (seen: string, site: string) => (await post(site, { 'x-forwarded-for': `198.51.100.${Math.random()}, ${seen}` })).status;
    const statuses = [];
    for (const site of ['un', 'deux', 'trois', 'quatre']) statuses.push(await from('203.0.113.9', `${site}.example`));
    expect(statuses).toEqual([202, 202, 202, 429]);
    expect(await from('203.0.113.10', 'cinq.example')).toBe(202);
  });

  it('are not for a page of another site to start', async () => {
    open(visits().visit);
    await start(scans);
    expect((await post('un.example', { origin: 'https://ailleurs.example' })).status).toBe(403);
    expect((await send('/api/scans', { method: 'POST', body: '{"address":"un.example"}' })).status).toBe(415);
  });
});
