import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import type { MetricId, RawCapture } from '@balise/schemas';
import { extractMetrics } from '@balise/measure-core';
import { launchBrowser } from '../src/browser.js';
import { captureRun, type CaptureOptions } from '../src/capture.js';
import { PROFILES } from '../src/profiles.js';
import { browserInstalled } from './browser.js';
import {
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

describe.skipIf(!installed)('captureRun', { timeout: 120_000 }, () => {
  let browser: Browser;
  let site: FixtureSite;

  beforeAll(async () => {
    browser = await launchBrowser();
    site = await startFixtureSite();
  }, 120_000);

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
    const large = resource((await run('/cut')).capture, '/large.bin');
    expect(large.transferredBytes).toBeGreaterThan(0);
    expect(large.transferredBytes).toBeLessThan(FIXTURE_LARGE_SENT_BYTES * 2);
    expect(large.decodedBytes).toBeNull();
  });

  it('counts what a redirect cost, not the body it declared', async () => {
    const moved = resource((await run('/moved')).capture, '/moved');
    expect(moved.transferredBytes).toBeGreaterThan(0);
    expect(moved.transferredBytes).toBeLessThan(3000);
  });

  it('names an answer whose size the browser never gave, and puts no figure on it', async () => {
    const { capture } = await run('/framed-cut');
    expect(capture.unsizedResponses).toHaveLength(1);
    expect(capture.unsizedResponses![0]!.url).toMatch(/\/large\.bin$/);
    expect(capture.resources.some((entry) => entry.url.endsWith('/large.bin'))).toBe(false);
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
});
