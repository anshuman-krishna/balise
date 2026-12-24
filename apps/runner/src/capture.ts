import type { Browser, BrowserContext, CDPSession, Page, Response } from 'playwright-core';
import type {
  CachePass,
  CapturedResource,
  EnvironmentFingerprint,
  RawCapture,
  ThrottleProfile,
} from '@balise/schemas';
import { buildFingerprint } from '@balise/measure-core';
import { NO_COVERAGE, startCoverage, stopCoverage, type CoverageByUrl } from './coverage.js';
import { NetworkLog } from './network-log.js';
import { profileFor, userAgentFor, type ProfileDefinition } from './profiles.js';
import { recordedUrl } from './recorded-url.js';
import { resourceTypeOf } from './resource-type.js';

export const DEFAULT_RUN_TIMEOUT_MS = 60_000;

/**
 * above this the decoded body is not read back: a video pulled into memory
 * buys one number and risks the run. it is recorded as unavailable.
 */
export const MAX_DECODED_READ_BYTES = 8 * 1024 * 1024;

export interface CaptureOptions {
  url: string;
  /** defaults to the origin of `url`. resources elsewhere are third party. */
  serviceOrigin?: string;
  profile: ThrottleProfile;
  pass: CachePass;
  runTimeoutMs?: number;
  /**
   * js and css coverage. off by default: v8 instruments execution to produce
   * it, which moves `js_execution_ms`, so it is part of the fingerprint.
   */
  coverage?: boolean;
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

const NODE_COUNT = 'document.getElementsByTagName("*").length';

/** a phase the protocol has no timing for reads -1, and a cache hit has none at all. */
function timingOf(response: Response, navigationStartedAt: number | null) {
  const { startTime, responseEnd } = response.request().timing();
  return {
    startMs: navigationStartedAt === null || startTime <= 0 ? null : startTime - navigationStartedAt,
    durationMs: responseEnd < 0 ? null : responseEnd,
  };
}

/** null for a redirect, an evicted body, or a response above the read cap. */
async function decodedSize(response: Response, transferredBytes: number): Promise<number | null> {
  if (transferredBytes > MAX_DECODED_READ_BYTES) return null;
  try {
    return (await response.body()).byteLength;
  } catch {
    return null;
  }
}

async function describeResource(
  response: Response,
  transferredBytes: number,
  coverage: CoverageByUrl,
  navigationStartedAt: number | null,
): Promise<CapturedResource> {
  const decodedBytes = await decodedSize(response, transferredBytes);
  const unused = coverage.get(response.url()) ?? null;
  return {
    url: recordedUrl(response.url()),
    resourceType: resourceTypeOf(response.request().resourceType()),
    transferredBytes,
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
    const transferredBytes = await log.transferredBytes(response);
    if (transferredBytes === null) {
      unsizedResponses.push({
        url: recordedUrl(response.url()),
        resourceType: resourceTypeOf(response.request().resourceType()),
      });
    } else {
      resources.push(await describeResource(response, transferredBytes, coverage, navigationStartedAt));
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

  try {
    if (options.pass === 'warm') await prime(context, options, profile, timeout);

    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    const cdp = await openSession(page, profile);
    const log = new NetworkLog(page, cdp);
    if (options.coverage === true) await startCoverage(page);

    await page.goto(options.url, { waitUntil: 'load', timeout });
    const domNodeCountAtLoad = Number(await page.evaluate(NODE_COUNT));
    await page.waitForLoadState('networkidle');
    const { requestCount, responses } = log.stop();
    const domNodeCountAtNetworkIdle = Number(await page.evaluate(NODE_COUNT));
    const jsExecutionMs = await scriptDurationMs(cdp);

    // bodies and coverage are read only now: reading them while the page loads
    // would put our own work inside the window being measured.
    const coverage = options.coverage === true ? await stopCoverage(page) : NO_COVERAGE;
    const read = await within(readResponses(log, responses, coverage), timeout, 'reading the responses back');

    return {
      capture: {
        serviceOrigin: options.serviceOrigin ?? new URL(options.url).origin,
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
