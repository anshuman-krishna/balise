import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import type { MetricId, RawCapture } from '@balise/schemas';
import { extractMetrics } from '@balise/measure-core';
import { launchBrowser } from '../src/browser.js';
import { captureRun, type CaptureOptions } from '../src/capture.js';
import { failureMessage } from '../src/measure.js';
import { PROFILES } from '../src/profiles.js';
import { browserInstalled } from './browser.js';
import {
  FIXTURE_BROKEN_PICTURE_BYTES,
  FIXTURE_BUSY_MS,
  FIXTURE_DOM_NODES,
  FIXTURE_LARGE_SENT_BYTES,
  FIXTURE_SCRIPT_BYTES,
  startFixtureSite,
  type FixtureSite,
} from './fixture-site.js';

const installed = await browserInstalled();

function resource(capture: RawCapture, path: string) {
  const found = capture.resources.find((entry) => new URL(entry.url).pathname === path);
  if (found === undefined) throw new Error(`nothing was recorded for ${path}`);
  return found;
}

describe.skipIf(!installed)('captureRun', () => {
  let browser: Browser;
  let site: FixtureSite;

  beforeAll(async () => {
    browser = await launchBrowser();
    site = await startFixtureSite();
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  const run = (path: string, options: Partial<CaptureOptions> = {}) =>
    captureRun(browser, { url: `${site.origin}${path}`, profile: 'desktop-fibre', pass: 'cold', ...options });

  it('captures a cold pass of the fixture site', async () => {
    const { capture, fingerprint } = await run('/');

    expect(capture.pass).toBe('cold');
    expect(capture.serviceOrigin).toBe(site.origin);
    // document, stylesheet, first-party script, third-party script
    expect(capture.requestCount).toBe(4);
    expect(capture.resources).toHaveLength(4);
    expect(capture.unsizedResponses).toBeUndefined();
    expect(capture.domNodeCountAtLoad).toBe(FIXTURE_DOM_NODES);
    expect(capture.domNodeCountAtNetworkIdle).toBe(FIXTURE_DOM_NODES);

    expect(fingerprint.throttleProfile).toBe('desktop-fibre');
    expect(fingerprint.viewportWidth).toBe(PROFILES['desktop-fibre'].viewportWidth);
    expect(fingerprint.browserBuild).toMatch(/^\d+\./);
  });

  it('feeds extraction, which attributes the other origin as third party', async () => {
    const metrics = extractMetrics((await run('/')).capture);
    const value = (id: MetricId) => metrics.values.find((metric) => metric.metricId === id)!.value;

    expect(value('third_party_bytes')).toBeGreaterThan(0);
    expect(value('third_party_bytes')).toBeLessThan(value('transferred_bytes'));
    expect(value('third_party_share_pct')).toBeCloseTo((value('third_party_bytes') / value('transferred_bytes')) * 100);
    expect(value('dom_node_count')).toBe(FIXTURE_DOM_NODES);
  });

  it('gives every run a fresh context, so a cold pass stays cold', async () => {
    const first = (await run('/cached')).capture;
    const second = (await run('/cached')).capture;
    expect(resource(second, '/cached.js').transferredBytes).toBe(resource(first, '/cached.js').transferredBytes);
    expect(resource(second, '/cached.js').transferredBytes).toBeGreaterThan(FIXTURE_SCRIPT_BYTES);
  });

  it('measures the time the page spends in its scripts', async () => {
    const { capture } = await run('/busy');
    expect(capture.jsExecutionMs).toBeGreaterThan(FIXTURE_BUSY_MS * 0.8);
    expect(capture.jsExecutionMs).toBeLessThan(FIXTURE_BUSY_MS * 1.8);
  });

  it('counts only the second load in a warm pass, from a filled cache', async () => {
    const busy = (await run('/busy', { pass: 'warm' })).capture;
    // twice the script time would be the priming load counted in.
    expect(busy.jsExecutionMs).toBeGreaterThan(FIXTURE_BUSY_MS * 0.8);
    expect(busy.jsExecutionMs).toBeLessThan(FIXTURE_BUSY_MS * 1.8);
    // document and stylesheet, once each.
    expect(busy.requestCount).toBe(2);

    const cached = (await run('/cached', { pass: 'warm' })).capture;
    expect(resource(cached, '/cached.js').transferredBytes).toBe(0);
    expect(resource(cached, '/style.css').transferredBytes).toBeGreaterThan(0);
  });

  it('counts what arrived of a download the page cancelled, not what it declared', async () => {
    const { capture } = await run('/cut');
    const large = resource(capture, '/large.bin');
    expect(large.transferredBytes).toBeGreaterThan(0);
    expect(large.transferredBytes).toBeLessThan(FIXTURE_LARGE_SENT_BYTES * 2);
    // the other one never said how long it would be.
    for (const answer of [large, resource(capture, '/stream')]) {
      expect(answer).toMatchObject({ cutShort: true, decodedBytes: null });
    }
  });

  it('marks a picture the browser gave up on, whose few bytes would otherwise pass for its size', async () => {
    const { capture } = await run('/broken-picture');
    const picture = resource(capture, '/broken.png');
    expect(picture.transferredBytes).toBeLessThan(FIXTURE_BROKEN_PICTURE_BYTES / 10);
    expect(capture.resources.filter((entry) => entry.cutShort).map((entry) => entry.url)).toEqual([picture.url]);
  });

  it('counts nothing the page made itself: no request, no bytes, no line in the inventory', async () => {
    const { capture } = await run('/assembled');
    // html, head, meta, title, link, body, img and two scripts: the made one was put in.
    expect(capture.domNodeCountAtNetworkIdle).toBe(9);
    expect(capture.requestCount).toBe(3);
    expect(capture.resources.map(({ url }) => new URL(url).pathname)).toEqual(['/assembled', '/style.css', '/app.js']);
  });

  it('records of every kind of answer what the server put on the wire, to the byte', async () => {
    const paths = [
      ...['/answers', '/app.js', '/zipped.js', '/chunked.js', '/revalidated.js', '/ahead.js'],
      ...['/broken.png', '/noise.png', '/none', '/large.bin', '/missing'],
    ];
    const wire = () => Object.fromEntries(paths.map((path) => [path, site.written.get(path)]));
    const recorded = (capture: RawCapture) =>
      Object.fromEntries(paths.map((path) => [path, resource(capture, path).transferredBytes]));

    const cold = (await run('/answers')).capture;
    expect(recorded(cold)).toEqual(wire());
    const warm = (await run('/answers', { pass: 'warm' })).capture;
    expect(recorded(warm)).toEqual(wire());
    expect(resource(warm, '/revalidated.js').transferredBytes).toBeLessThan(FIXTURE_SCRIPT_BYTES / 10);

    for (const capture of [cold, warm]) {
      // a 204, a HEAD and a 304 have no body to lose, whatever they declare.
      expect(capture.resources.filter((entry) => entry.cutShort).map((entry) => new URL(entry.url).pathname)).toEqual(['/broken.png']);
      // no script reads this one, and the browser leaves out the end of its chunks.
      expect(resource(capture, '/empty').transferredBytes).toBe(site.written.get('/empty')! - '0\r\n\r\n'.length);
      for (const path of ['/app.js', '/zipped.js', '/chunked.js', '/revalidated.js']) {
        expect(resource(capture, path).decodedBytes, path).toBe(FIXTURE_SCRIPT_BYTES);
      }
    }
  });

  it('asks the site for nothing the page did not ask for', async () => {
    const askedBy = async (path: string) => {
      site.asked.length = 0;
      await run(path);
      // chromium wants this one for itself, once in the life of the browser.
      return site.asked.filter((entry) => entry !== 'GET /favicon.ico').toSorted();
    };
    expect(await askedBy('/answers')).toEqual([
      ...['GET /ahead.js', 'GET /answers', 'GET /app.js', 'GET /broken.png', 'GET /chunked.js', 'GET /empty', 'GET /missing'],
      ...['GET /noise.png', 'GET /none', 'GET /revalidated.js', 'GET /style.css', 'GET /zipped.js', 'HEAD /large.bin'],
    ]);
    expect(await askedBy('/framed')).toEqual([
      ...['GET /framed', 'GET /style.css'],
      ...['GET elsewhere/broken.png', 'GET elsewhere/frame', 'GET elsewhere/large.bin', 'GET elsewhere/stream', 'GET elsewhere/style.css'],
    ]);
  });

  it('opens no window for a page, and measures the page', async () => {
    site.asked.length = 0;
    const { capture } = await run('/windows');
    expect(site.asked.filter((entry) => entry !== 'GET /favicon.ico').toSorted()).toEqual(['GET /style.css', 'GET /windows']);
    expect(capture.resources.map(({ url }) => new URL(url).pathname)).toEqual(['/windows', '/style.css']);
    expect(capture.requestCount).toBe(2);
    expect(capture.domNodeCountAtNetworkIdle).toBe(9);
  });

  it('lets whoever sets a limit hear of what a service worker asks for, which is in no figure', async () => {
    vi.stubEnv('PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS', '1');
    let heard = 0;
    const { capture } = await run('/registers', { onRequest: () => (heard += 1) });
    vi.unstubAllEnvs();
    expect(capture.requestCount).toBe(2);
    // the page, its stylesheet, the worker and its three files.
    expect(heard).toBeGreaterThanOrEqual(5);
  });

  it('takes the origin a page moved to for its own, and the redirect for the only thing from elsewhere', async () => {
    const { capture } = await run('/left');
    const home = new URL(resource(capture, '/home').url).origin;
    expect(home).not.toBe(site.origin);
    expect(capture.serviceOrigin).toBe(home);
    const { values } = extractMetrics(capture);
    const thirdParty = values.find(({ metricId }) => metricId === 'third_party_bytes')!.value;
    expect(thirdParty).toBe(resource(capture, '/left').transferredBytes);
    expect(thirdParty).toBeLessThan(FIXTURE_SCRIPT_BYTES / 4);
  });

  it('counts what a redirect cost, not the body it declared', async () => {
    const moved = resource((await run('/moved')).capture, '/moved');
    expect(moved.transferredBytes).toBeGreaterThan(0);
    expect(moved.transferredBytes).toBeLessThan(3000);
    expect(moved.cutShort).toBeUndefined();
  });

  it('names an answer whose size the browser never gave, and puts no figure on it', async () => {
    const { capture } = await run('/framed');
    const paths = (entries: readonly { url: string }[]) => entries.map((entry) => new URL(entry.url).pathname).toSorted();
    expect(paths(capture.unsizedResponses!)).toEqual(['/large.bin', '/stream']);
    expect(paths(capture.resources)).toEqual(['/broken.png', '/frame', '/framed', '/style.css', '/style.css']);
  });

  it('keeps query strings out of the record', async () => {
    const { capture } = await run('/private?visitor=jeanne');
    expect(resource(capture, '/app.js').url).toBe(`${site.origin}/app.js?`);
    expect(resource(capture, '/private').url).toBe(`${site.origin}/private?`);
    expect(JSON.stringify(capture)).not.toMatch(/s3cr3t|jeanne|frag/);
  });

  it('records what the browser did with each resource, and its decoded size', async () => {
    const { capture, fingerprint } = await run('/');
    const document = resource(capture, '/');

    expect(document.resourceType).toBe('document');
    expect(resource(capture, '/app.js')).toMatchObject({ resourceType: 'script', decodedBytes: FIXTURE_SCRIPT_BYTES });
    expect(resource(capture, '/style.css').resourceType).toBe('stylesheet');

    // coverage was not asked for, so it is absent rather than zero.
    expect(document.unusedDecodedBytes).toBeNull();
    expect(fingerprint.coverageEnabled).toBe(false);

    // the document starts the navigation everything else is measured from.
    expect(document.startMs).toBe(0);
    for (const entry of capture.resources) {
      expect(entry.startMs).toBeGreaterThanOrEqual(0);
      expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('reports unused decoded bytes only when coverage was asked for', async () => {
    const { capture, fingerprint } = await run('/', { coverage: true });
    expect(fingerprint.coverageEnabled).toBe(true);
    // the script is one comment, so v8 has no function to report on it.
    const script = resource(capture, '/app.js');
    expect(script.unusedDecodedBytes ?? 0).toBeLessThanOrEqual(script.decodedBytes!);
    expect(resource(capture, '/style.css').unusedDecodedBytes).not.toBeNull();
  });

  it('fails a hung run rather than waiting on it', async () => {
    await expect(run('/', { profile: 'mobile-3g', runTimeoutMs: 1 })).rejects.toThrow(/[Tt]imeout/);
  });

  it('names what kept a page from coming to rest', async () => {
    const failure = await run('/open', { runTimeoutMs: 3_000 }).then(() => null, failureMessage);
    expect(failure).toBe(`the page was still loading ${site.origin}/stream? after 3000 ms`);
  });
});
