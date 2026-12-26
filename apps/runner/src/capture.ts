import { errors, type Browser, type BrowserContext, type CDPSession, type Page, type Response } from 'playwright-core';
import type {
  CachePass,
  CapturedResource,
  EnvironmentFingerprint,
  RawCapture,
  ThrottleProfile,
} from '@balise/schemas';
import { buildFingerprint } from '@balise/measure-core';
import { NO_COVERAGE, startCoverage, stopCoverage, type CoverageByUrl } from './coverage.js';
import { NetworkLog, type Arrival } from './network-log.js';
import { profileFor, userAgentFor, type ProfileDefinition } from './profiles.js';
import { recordedUrl } from './recorded-url.js';
import { resourceTypeOf } from './resource-type.js';

export const DEFAULT_RUN_TIMEOUT_MS = 60_000;

export interface CaptureOptions {
  url: string;
  profile: ThrottleProfile;
  pass: CachePass;
  runTimeoutMs?: number;
  /**
   * js and css coverage. off by default: v8 instruments execution to produce
   * it, which moves `js_execution_ms`, so it is part of the fingerprint.
   */
  coverage?: boolean;
  /** hears of each request of anything the page set going, for whoever sets a limit to them. */
  onRequest?: () => void;
}

export interface CaptureResult {
  capture: RawCapture;
  fingerprint: EnvironmentFingerprint;
}

function newContext(browser: Browser, profile: ProfileDefinition): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: profile.viewportWidth, height: profile.viewportHeight },
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.isMobile,
    locale: profile.locale,
    timezoneId: profile.timezone,
    userAgent: userAgentFor(profile, browser.version()),
    acceptDownloads: false,
  });
}

/** the one protocol session a page is throttled, observed and timed through. */
async function openSession(page: Page, profile: ProfileDefinition): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottlingRate });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.network?.latencyMs ?? 0,
    downloadThroughput: profile.network?.downloadBytesPerSecond ?? -1,
    uploadThroughput: profile.network?.uploadBytesPerSecond ?? -1,
  });
  return cdp;
}

/**
 * script time since the session was opened. chromium answers only on a session
 * that enabled the performance domain; any other gets an empty list, which is
 * an error here and not a page that ran no script.
 */
async function scriptDurationMs(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const seconds = metrics.find((metric) => metric.name === 'ScriptDuration')?.value;
  if (seconds === undefined) throw new Error('chromium did not report a script duration');
  return seconds * 1000;
}

async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** waits until nothing is loading. a stream left open never ends, and the failure names it. */
async function settle(page: Page, log: NetworkLog, timeout: number): Promise<void> {
  try {
    await page.waitForLoadState('networkidle');
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    const [first, ...others] = log.loading();
    const rest = others.length === 0 ? '' : ` and ${others.length} more`;
    throw new Error(`the page was still loading ${first ?? 'something'}${rest} after ${timeout} ms`);
  }
}

/** asked over the protocol: playwright's own way counts as a click, and a page that was clicked may open windows. */
async function countNodes(cdp: CDPSession): Promise<number> {
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.getElementsByTagName("*").length' });
  return Number(result.value);
}

/** a phase the protocol has no timing for reads -1, and a cache hit has none at all. */
function timingOf(response: Response, navigationStartedAt: number | null) {
  const { startTime, responseEnd } = response.request().timing();
  return {
    startMs: navigationStartedAt === null || startTime <= 0 ? null : startTime - navigationStartedAt,
    durationMs: responseEnd < 0 ? null : responseEnd,
  };
}

function describeResource(
  response: Response,
  { transferredBytes, decodedBytes, cutShort }: Arrival & { transferredBytes: number },
  coverage: CoverageByUrl,
  navigationStartedAt: number | null,
): CapturedResource {
  const unused = coverage.get(response.url()) ?? null;
  return {
    url: recordedUrl(response.url()),
    resourceType: resourceTypeOf(response.request().resourceType()),
    transferredBytes,
    ...(cutShort ? { cutShort } : {}),
    decodedBytes,
    unusedDecodedBytes: unused === null || decodedBytes === null ? null : Math.min(unused, decodedBytes),
    ...timingOf(response, navigationStartedAt),
  };
}

/** the earliest request of the navigation, or null when no response reported a time. */
function navigationStart(responses: readonly Response[]): number | null {
  const starts = responses
    .map((response) => response.request().timing().startTime)
    .filter((start) => start > 0);
  return starts.length === 0 ? null : Math.min(...starts);
}

async function readResponses(
  log: NetworkLog,
  responses: readonly Response[],
  coverage: CoverageByUrl,
): Promise<Pick<RawCapture, 'resources' | 'unsizedResponses'>> {
  const navigationStartedAt = navigationStart(responses);
  const resources: CapturedResource[] = [];
  const unsizedResponses: NonNullable<RawCapture['unsizedResponses']> = [];

  for (const response of responses) {
    const { transferredBytes, ...arrival } = await log.arrivalOf(response);
    if (transferredBytes === null) {
      unsizedResponses.push({
        url: recordedUrl(response.url()),
        resourceType: resourceTypeOf(response.request().resourceType()),
      });
    } else {
      resources.push(describeResource(response, { transferredBytes, ...arrival }, coverage, navigationStartedAt));
    }
  }
  return { resources, ...(unsizedResponses.length === 0 ? {} : { unsizedResponses }) };
}

/** fills the context's cache, then leaves: nothing of this load is measured. */
async function prime(context: BrowserContext, options: CaptureOptions, profile: ProfileDefinition, timeout: number) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  await openSession(page, profile);
  await page.goto(options.url, { waitUntil: 'load', timeout });
  await page.waitForLoadState('networkidle');
  await page.close();
}

/**
 * one measurement of one address, in a context nothing else has used. the warm
 * pass loads the page once to fill the cache and measures a second tab, so
 * neither the first load's scripts nor its late requests are counted.
 *
 * the navigation, the wait for the network and the reading back each carry the
 * timeout: a hung run is a failed run, not a slow one.
 */
export async function captureRun(browser: Browser, options: CaptureOptions): Promise<CaptureResult> {
  const profile = profileFor(options.profile);
  const timeout = options.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const context = await newContext(browser, profile);

  if (options.onRequest !== undefined) context.on('request', options.onRequest);

  try {
    if (options.pass === 'warm') await prime(context, options, profile, timeout);

    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    const cdp = await openSession(page, profile);
    const log = new NetworkLog(page, cdp);
    if (options.coverage === true) await startCoverage(page);

    await page.goto(options.url, { waitUntil: 'load', timeout });
    const domNodeCountAtLoad = await countNodes(cdp);
    await settle(page, log, timeout);
    const { requestCount, responses } = log.stop();
    const domNodeCountAtNetworkIdle = await countNodes(cdp);
    const jsExecutionMs = await scriptDurationMs(cdp);

    // read only now: while the page loads it would put our own work inside the
    // window being measured.
    const coverage = options.coverage === true ? await stopCoverage(page) : NO_COVERAGE;
    const read = await within(readResponses(log, responses, coverage), timeout, 'reading the responses back');

    return {
      capture: {
        // where the page ended up. one that moved to www is not a third party of itself.
        serviceOrigin: new URL(page.url()).origin,
        pass: options.pass,
        ...read,
        requestCount,
        domNodeCountAtLoad,
        domNodeCountAtNetworkIdle,
        jsExecutionMs,
      },
      fingerprint: buildFingerprint({
        browserBuild: browser.version(),
        throttleProfile: profile.id,
        imageDigest: process.env.BALISE_IMAGE_DIGEST,
        region: process.env.BALISE_REGION,
        coverageEnabled: options.coverage === true,
      }),
    };
  } finally {
    await context.close();
  }
}
