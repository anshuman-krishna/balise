import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sandboxed } from '../src/browser.js';
import { readAddress, scan, type ScanOptions, type ScanRefusal } from '../src/scan.js';
import { browserInstalled } from './browser.js';

describe('readAddress', () => {
  it.each([
    ['www.mairie.example', 'https://www.mairie.example/'],
    [' mairie.example/page?q=1#haut ', 'https://mairie.example/page?q=1'],
    ['HTTP://MAIRIE.example:80/', 'http://mairie.example/'],
    ['https://mairie-été.example', 'https://xn--mairie-t-h1ab.example/'],
  ])('opens %s', (typed, address) => {
    expect(readAddress(typed)?.href).toBe(address);
  });

  it.each([
    ...['', ' ', 'mairie', 'localhost', 'localhost:3000', '127.0.0.1', 'http://127.1/', 'http://2130706433/'],
    ...['http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://93.184.216.34/'],
    ...['https://mairie.example:8080/', 'https://mairie.example:22/', 'https://qui:quoi@mairie.example/'],
    ...['file:///etc/passwd', 'ftp://mairie.example/', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,<p>'],
    `https://mairie.example/${'a'.repeat(2_000)}`,
  ])('opens nothing for %s', (typed) => {
    expect(readAddress(typed)).toBeNull();
  });
});

it('asks for the sandbox of the browser, whatever the environment says of it', async () => {
  vi.stubEnv('BALISE_CHROMIUM_SANDBOX', 'off');
  const launch = vi.spyOn(chromium, 'launch').mockRejectedValue(new Error('no usable sandbox'));
  await expect(scan(new URL('https://site.example/'))).rejects.toThrow('no usable sandbox');
  expect(launch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chromiumSandbox: true }));
  launch.mockRestore();
  vi.unstubAllEnvs();
});

const PUBLIC = '93.184.216.34';

describe.skipIf(!(await browserInstalled()))('scan', () => {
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

  /** the made-up internet of these tests has one public machine, the site, and one name that points inside. */
  const visit = (options: ScanOptions = {}) =>
    scan(new URL('http://site.example/'), {
      ...{ runTimeoutMs: 15_000, sandbox: sandboxed() },
      ...options,
      guard: {
        resolve: async (host) => {
          if (host === 'site.example') return [PUBLIC];
          if (host === 'intranet.example') return ['10.0.0.7'];
          throw new Error('no such name');
        },
        dial: () => connect((site.address() as AddressInfo).port, '127.0.0.1'),
        ...options.guard,
      },
    });

  it('measures the page three times, and says the same of a name that points inside and of one nobody has', async () => {
    respond = html('<img src="http://intranet.example/" alt=""><img src="http://nobody.example/" alt=""><p>du texte</p>');
    let noted: readonly ScanRefusal[] = [];
    const { measurement, refusals } = await visit({ onRefusals: (all) => (noted = all) });
    expect(measurement.failures).toEqual([]);
    expect(measurement.runs.map(({ capture }) => capture.resources.map(({ url }) => url))).toEqual(
      [1, 2, 3].map(() => ['http://site.example/']),
    );
    const named = (hosts: readonly { host: string; reason: string }[]) =>
      hosts.map(({ host, reason }) => `${host} ${reason}`).sort();
    expect(named(refusals)).toEqual(['intranet.example unreachable', 'nobody.example unreachable']);
    expect(named(noted)).toEqual(['intranet.example private-address', 'nobody.example unknown-name']);
  });

  it('says no more of an address that points inside than of one that does not exist', async () => {
    const ofName = async (address: string) => {
      const { measurement, refusals } = await visit({ guard: { resolve: async () => (address === '' ? [] : [address]) } });
      return { runs: measurement.runs, failures: measurement.failures, refusals };
    };
    const inside = await ofName('10.0.0.7');
    expect(inside.failures).toHaveLength(3);
    expect(inside).toEqual(await ofName(''));
  });

  it('is over with the first run that fails, since a figure takes all three', async () => {
    let over = 0;
    const asked: string[] = [];
    respond = (request) => {
      asked.push(`in run ${over + 1}`);
      request.socket.destroy();
    };
    const { measurement } = await visit({ onRun: (finished) => (over = finished) });
    expect(measurement.failures).toEqual([
      { run: 1, message: expect.stringContaining('net::ERR_') },
      ...[2, 3].map((run) => ({ run, message: 'a run before it failed, and a figure takes all three' })),
    ]);
    expect(asked).toEqual(['in run 1']);
  });

  it('ends on time when no name server answers', async () => {
    respond = html(Array.from({ length: 60 }, (_, index) => `<img src="http://slow-${index}.example/" alt="">`).join(''));
    const started = performance.now();
    const { measurement } = await visit({
      timeLimitMs: 6_000,
      guard: { resolve: (host) => (host === 'site.example' ? Promise.resolve([PUBLIC]) : new Promise(() => {})) },
    });
    expect(measurement.runs).toEqual([]);
    expect(measurement.failures.at(-1)).toEqual({ run: 3, message: 'there was no time left' });
    // the start and the end of a browser take their time on a busy machine, a lookup without a limit takes for ever.
    expect(performance.now() - started).toBeLessThan(40_000);
  });

  it('ends when the page asks for more than a scan opens', async () => {
    let opened = 0;
    respond = (request, response) => {
      if (request.url === '/') opened += 1;
      html('<script>for (let index = 0; index < 500; index += 1) fetch("/?" + index)</script>')(request, response);
    };
    const { measurement, refusals } = await visit({ maxRequests: 100 });
    expect(measurement.runs).toEqual([]);
    expect(measurement.failures[0]).toEqual({ run: 1, message: 'the page asked for more than a scan opens' });
    expect(refusals).toContainEqual({ host: '', port: 0, reason: 'too-many-requests' });
    // a page like that is not opened a second time.
    expect(opened).toBe(1);
  });

  it('gives the page no shared worker, which could ask for anything unheard', async () => {
    const asked: string[] = [];
    respond = (request, response) => {
      asked.push(request.url!);
      html('<script>new SharedWorker("/shared.js")</script>')(request, response);
    };
    expect((await visit()).measurement.failures).toEqual([]);
    expect(asked).toEqual(['/', '/', '/']);
  });

  it('ends when whoever started it says so', async () => {
    respond = html('<script>addEventListener("load", () => setTimeout(() => { for (;;); }, 50));</script>');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 3_000);
    const { measurement } = await visit({ signal: stop.signal });
    expect(measurement.runs).toEqual([]);
    expect(measurement.failures).toHaveLength(3);
  });
});
