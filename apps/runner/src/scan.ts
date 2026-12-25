import { isIP } from 'node:net';
import { MINIMUM_RUNS } from '@balise/measure-core';
import type { ThrottleProfile } from '@balise/schemas';
import { startGuard, type GuardOptions, type Refusal, type RefusalReason } from './guard.js';
import { measure, type Measurement, type MeasureOptions } from './measure.js';

/** what a stranger typed, as an address of the public web, or null. names only: a number is nobody's website. */
export function readAddress(typed: string): URL | null {
  const text = typed.trim();
  const written = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (written.length > 2_000 || !URL.canParse(written)) return null;
  const url = new URL(written);
  const named = url.hostname.includes('.') && !url.hostname.startsWith('[') && isIP(url.hostname) === 0;
  if (!named || url.username !== '' || url.password !== '' || url.port !== '') return null;
  url.hash = '';
  return url;
}

/**
 * a refusal as a visitor is told it. whoever typed the address may have written
 * the page as well, and put any name in it: told apart, "nobody has that name"
 * and "that name points inside" would say which names exist in this network.
 */
export interface ToldRefusal extends Omit<Refusal, 'reason'> {
  reason: Exclude<RefusalReason, 'private-address' | 'unknown-name'>;
}

const told = ({ host, port, reason }: Refusal): ToldRefusal => ({
  ...{ host, port },
  reason: reason === 'private-address' || reason === 'unknown-name' ? 'unreachable' : reason,
});

export interface ScanOptions extends Pick<MeasureOptions, 'onRun' | 'signal'> {
  guard?: GuardOptions;
  profile?: ThrottleProfile;
  runTimeoutMs?: number;
  /** for everything together, from the start of the browser on. */
  timeLimitMs?: number;
  /** the browser runs in its sandbox, whatever the environment says. only a test on a machine without one asks for less. */
  sandbox?: boolean;
  /** the refusals with their true reasons. for the log of whoever runs this, never for the visitor. */
  onRefusals?: (refusals: readonly Refusal[]) => void;
}

export interface Scan {
  measurement: Measurement;
  /** what the page asked for and was not given. */
  refusals: ToldRefusal[];
}

/** three runs, on their own: enough to say how far they lie apart, and as short as a measurement can be. */
export async function scan(url: URL, options: ScanOptions = {}): Promise<Scan> {
  const { profile = 'mobile-4g', runTimeoutMs = 20_000, timeLimitMs = 90_000, sandbox = true, onRun, onRefusals } = options;
  const guard = await startGuard(options.guard);
  try {
    const measurement = await measure({
      ...{ url: url.href, profile, pass: 'cold', runs: MINIMUM_RUNS, runTimeoutMs },
      browser: { args: guard.browserArgs, sandbox },
      signal: AbortSignal.any([AbortSignal.timeout(timeLimitMs), ...(options.signal === undefined ? [] : [options.signal])]),
      ...(onRun === undefined ? {} : { onRun }),
    });
    onRefusals?.(guard.refusals);
    return { measurement, refusals: guard.refusals.map(told) };
  } finally {
    await guard.close();
  }
}
