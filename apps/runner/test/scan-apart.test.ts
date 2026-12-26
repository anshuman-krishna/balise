import type * as FileSystem from 'node:fs/promises';
import { once } from 'node:events';
import { readdir, readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sandboxed } from '../src/browser.js';
import { scanApart, type ApartOptions, type ScannerProcess } from '../src/scan-apart.js';
import type { Scan } from '../src/scan.js';
import { browserInstalled } from './browser.js';

/** whether the folder of a scan can be removed. */
const removal = vi.hoisted(() => ({ fails: false }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FileSystem>();
  const busy = () => Promise.reject(new Error('EBUSY: resource busy or locked'));
  return { ...real, rm: (...asked: Parameters<typeof rm>) => (removal.fails && String(asked[0]).includes('balise-scan-') ? busy() : real.rm(...asked)) };
});

const SITE = new URL('http://site.example/');

/** where the scans of a test put their own folders, so that it can see whether they left any. */
let temporary: string;
const TEMPORARY = ['TMPDIR', 'TEMP', 'TMP'] as const;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'balise-apart-'));
  for (const name of TEMPORARY) vi.stubEnv(name, temporary);
});
afterEach(async () => {
  removal.fails = false;
  vi.unstubAllEnvs();
  await rm(temporary, { recursive: true, force: true });
});
const leftovers = () => readdir(temporary).then((names) => names.filter((name) => name.startsWith('balise-scan-')));

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('a scan in a process of its own', () => {
  const FOUND: Scan = {
    measurement: { startedAt: '2026-09-01T08:00:00.000Z', finishedAt: '2026-09-01T08:01:00.000Z', requestedRuns: 3, runs: [], failures: [] },
    refusals: [],
  };
  /** a stand-in for the real one, which says its process number as the number of finished runs. */
  async function scannerThat(does: string): Promise<ScannerProcess> {
    const module = join(temporary, 'scanner.mjs');
    await writeFile(module, `const say = (said) => process.send(said);\nconst FOUND = ${JSON.stringify(FOUND)};\n${does}`);
    return { module };
  }
  async function apart(does: string, options: Partial<ApartOptions> = {}): Promise<{ found: Scan | Error; pid: number }> {
    let pid = 0;
    const scanner = await scannerThat(does);
    const found = await scanApart(SITE, { scanner, graceMs: 500, onRun: (said) => (pid = said), ...options }).catch((error: Error) => error);
    return { found, pid };
  }
  const HELLO = `say({ kind: 'run', finished: process.pid, of: 3 });`;

  it('gets the address and the limits, and gives back what it found', async () => {
    const refused: unknown[] = [];
    const { found } = await apart(
      `process.once('message', (order) => {
        say({ kind: 'refusals', refusals: [{ host: JSON.stringify(order), port: 1, reason: 'port' }] });
        process.send({ kind: 'done', scan: FOUND }, () => process.disconnect());
      });`,
      { timeLimitMs: 60_000, maxRequests: 7, onRefusals: (all) => refused.push(...all) },
    );
    expect(found).toEqual(FOUND);
    expect(refused).toEqual([{ host: '{"url":"http://site.example/","timeLimitMs":60000,"maxRequests":7}', port: 1, reason: 'port' }]);
    expect(await leftovers()).toEqual([]);
  });

  it('knows of its surroundings what it needs, and none of the secrets in them', async () => {
    for (const name of ['BALISE_TOKEN', 'BALISE_SERVER', 'DATABASE_PASSWORD']) vi.stubEnv(name, 'a secret of the server');
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', 'where the browsers are');
    let env: Record<string, string> = {};
    await apart(
      `say({ kind: 'refusals', refusals: [process.env] });
      process.send({ kind: 'done', scan: FOUND }, () => process.disconnect());`,
      { onRefusals: ([all]) => (env = all as unknown as typeof env) },
    );
    expect(env.PLAYWRIGHT_BROWSERS_PATH).toBe('where the browsers are');
    expect(Object.keys(env)).not.toContain('BALISE_TOKEN');
    expect(JSON.stringify(env)).not.toContain('a secret of the server');
  });

  it('counts for what it found, also when its folder cannot be removed', async () => {
    removal.fails = true;
    const left: string[] = [];
    const { found } = await apart(`process.send({ kind: 'done', scan: FOUND }, () => process.disconnect());`, {
      onLeftover: (folder, error) => left.push(`${folder} ${error.message}`),
    });
    expect(found).toEqual(FOUND);
    expect(left).toEqual([expect.stringMatching(/balise-scan-\w+ EBUSY/)]);
  });

  it('fails with the reason when it does not start', async () => {
    const { found } = await apart(`throw new Error('no such module');`);
    expect(String(found)).toMatch(/ended with 1: Error: no such module$/);
  });

  it('takes its folder along when the browser it left behind makes it again', async () => {
    const [browser, written] = [join(temporary, 'browser.mjs'), join(temporary, 'written')];
    await writeFile(
      browser,
      `import { mkdirSync, writeFileSync } from 'node:fs';
process.once('disconnect', () => setTimeout(() => {
  mkdirSync(process.env.TMPDIR + '/profile', { recursive: true });
  writeFileSync(process.env.TMPDIR + '/profile/state', 'closed');
  writeFileSync(${JSON.stringify(written)}, '');
  process.exit();
}, 300));
process.send('open');`,
    );
    const { found } = await apart(
      `const { fork } = await import('node:child_process');
      const browser = fork(${JSON.stringify(browser)}, [], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      browser.once('message', () => process.exit(3));`,
      { graceMs: 20_000 },
    );
    expect(String(found)).toContain('ended with 3');
    await vi.waitFor(() => readFile(written), 20_000);
    expect(await leftovers()).toEqual([]);
  });

  it('runs out of memory on its own', async () => {
    const { found, pid } = await apart(`${HELLO} const all = []; for (;;) all.push(new Array(100_000).fill(0).map(String));`, { memoryMb: 64 });
    expect(String(found)).toMatch(/the process of the scan ended with .*heap/);
    expect(isRunning(pid)).toBe(false);
    expect(await leftovers()).toEqual([]);
  });

  it('is ended when its time is over and it does not end by itself', async () => {
    const { found, pid } = await apart(`${HELLO} for (;;);`, { timeLimitMs: 1_000 });
    expect(String(found)).toContain('ended with SIGKILL');
    expect(isRunning(pid)).toBe(false);
  });

  it('is ended after it said what it found, and what it found counts', async () => {
    const { found, pid } = await apart(`${HELLO} say({ kind: 'done', scan: FOUND }); setInterval(() => {}, 1_000);`, { timeLimitMs: 60_000 });
    expect(found).toEqual(FOUND);
    expect(isRunning(pid)).toBe(false);
  });

  it.each(['process.on("disconnect", () => process.exit(0)); setInterval(() => {}, 1_000);', 'for (;;);'])(
    'ends when it is told to, and when it does not listen: %s',
    async (then) => {
      const stop = new AbortController();
      const { found, pid } = await apart(`${HELLO} ${then}`, {
        signal: stop.signal,
        onRun: (said) => {
          process.nextTick(() => stop.abort(new Error('nobody wants it any more')));
          return said;
        },
      });
      expect(String(found)).toContain('nobody wants it any more');
      expect(pid === 0 || !isRunning(pid)).toBe(true);
      expect(await leftovers()).toEqual([]);
    },
  );

  it('is not started for nobody', async () => {
    await expect(scanApart(SITE, { scanner: { module: 'nowhere.mjs' }, signal: AbortSignal.abort(new Error('closed')) })).rejects.toThrow('closed');
  });
});

describe.skipIf(!(await browserInstalled()))('the real one', () => {
  let site: Server;
  let respond: RequestListener;
  beforeAll(async () => {
    site = createServer((request, response) => respond(request, response)).listen(0, '127.0.0.1');
    await once(site, 'listening');
  });
  afterAll(() => {
    site.closeAllConnections();
    site.close();
  });
  const html = (body: string): RequestListener => (_, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>une page</title><link rel="icon" href="data:,">${body}`);
  };

  const fileUrl = (path: string) => pathToFileURL(join(import.meta.dirname, path)).href;
  /** on a made-up internet with one public machine in it, the site of the test, and one name that points inside. */
  const visit = async (options: Partial<ApartOptions> = {}) => {
    const module = join(temporary, 'scanner.mjs');
    await writeFile(
      module,
      `import { connect } from 'node:net';
import { answerOne } from '${fileUrl('../src/scan-apart.ts')}';
const names = { 'site.example': ['93.184.216.34'], 'intranet.example': ['10.0.0.7'] };
answerOne({ guard: { resolve: async (host) => names[host] ?? [], dial: () => connect(${(site.address() as AddressInfo).port}, '127.0.0.1') } });`,
    );
    return scanApart(SITE, {
      scanner: { module, execArgv: ['--experimental-strip-types', '--no-warnings', '--import', fileUrl('../../../scripts/ts-loader.mjs')] },
      ...{ runTimeoutMs: 15_000, sandbox: sandboxed() },
      ...options,
    });
  };

  /** what still runs from the folder of a scan. windows says it by not letting go of the folder. */
  async function browsersLeft(): Promise<string[]> {
    if (process.platform !== 'linux') return leftovers();
    const running = await readdir('/proc').then((names) => names.filter((name) => /^\d+$/.test(name)));
    const commands = await Promise.all(running.map((pid) => readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')));
    return commands.filter((command) => command.includes(temporary));
  }

  it('measures a page and leaves nothing behind', async () => {
    respond = html('<img src="http://intranet.example/" alt=""><p>du texte</p>');
    const seen: string[] = [];
    const { measurement, refusals } = await visit({
      onRun: (finished, of) => seen.push(`${finished} of ${of}`),
      onRefusals: (all) => seen.push(...all.map(({ host, reason }) => `${host} ${reason}`)),
    });
    expect(measurement.failures).toEqual([]);
    expect(measurement.runs.map(({ capture }) => capture.requestCount)).toEqual([2, 2, 2]);
    expect(refusals).toEqual([{ host: 'intranet.example', port: 80, reason: 'unreachable' }]);
    expect(seen).toEqual(['1 of 3', '2 of 3', '3 of 3', 'intranet.example private-address']);
    expect(await browsersLeft()).toEqual([]);
  });

  it('ends for a page that prints without end, and the browser with it', async () => {
    respond = html('<script>const all = "x".repeat(20_000_000); for (let index = 0; index < 40; index += 1) console.log(index + all);</script>');
    // the process fills up, or the run fails before it does. either way there is no figure.
    const came = await visit({ memoryMb: 128 }).then(
      ({ measurement }) => `${measurement.runs.length} runs, ${measurement.failures[0]?.message}`,
      (error: Error) => error.message,
    );
    expect(came).toMatch(/^(the process of the scan ended with|0 runs, )/);
    await vi.waitFor(async () => expect(await browsersLeft()).toEqual([]), { timeout: 20_000 });
    expect(await leftovers()).toEqual([]);

    // whoever started it goes on, with the next one.
    respond = html('<p>du texte</p>');
    expect((await visit()).measurement.runs).toHaveLength(3);
  });

  it('is gone soon after it is told to stop, in the middle of a page that never rests', async () => {
    respond = html('<script>addEventListener("load", () => setTimeout(() => { for (;;); }, 50));</script>');
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error('forgotten')), 4_000);
    await expect(visit({ signal: stop.signal })).rejects.toThrow('forgotten');
    await vi.waitFor(async () => expect(await browsersLeft()).toEqual([]), { timeout: 20_000 });
  });
});
