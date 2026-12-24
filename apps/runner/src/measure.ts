import type { EnvironmentFingerprint, RawCapture } from '@balise/schemas';
import { launchBrowser } from './browser.js';
import { captureRun, type CaptureOptions } from './capture.js';
import { resolveRunCount } from './policy.js';
import { recordedUrl } from './recorded-url.js';

export interface MeasureOptions extends CaptureOptions {
  /** five by default, never below three. */
  runs?: number;
  onRun?: (finished: number, requested: number) => void;
}

export interface Measurement {
  startedAt: string;
  finishedAt: string;
  requestedRuns: number;
  runs: { capture: RawCapture; fingerprint: EnvironmentFingerprint }[];
  /** a run that failed is counted from one, kept, and never made up for. */
  failures: { run: number; message: string }[];
}

/** loads one address several times, each in a fresh context of one browser. */
export async function measure(options: MeasureOptions): Promise<Measurement> {
  const { runs: requested, onRun, ...capture } = options;
  const requestedRuns = resolveRunCount(requested);
  const measurement: Omit<Measurement, 'finishedAt'> = {
    startedAt: new Date().toISOString(),
    requestedRuns,
    runs: [],
    failures: [],
  };
  const browser = await launchBrowser();
  try {
    for (let run = 1; run <= requestedRuns; run += 1) {
      try {
        measurement.runs.push(await captureRun(browser, capture));
      } catch (error) {
        measurement.failures.push({ run, message: failureMessage(error) });
      }
      onRun?.(run, requestedRuns);
    }
  } finally {
    await browser.close();
  }
  return { ...measurement, finishedAt: new Date().toISOString() };
}

/** the first line only, and no query string in it: a failure is recorded like the rest. */
export function failureMessage(error: unknown): string {
  const [line = ''] = (error instanceof Error ? error.message : String(error)).split('\n');
  return line.replace(/\bhttps?:\/\/[^\s"')]+/g, (address) => (URL.canParse(address) ? recordedUrl(address) : 'http://?'));
}
