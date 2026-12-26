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

/** what ends a whole scan, and not one connection of it. */
type Limit = 'too-slow' | 'too-many-requests';

const ENDED: Record<Limit, string> = {
  'too-slow': 'there was no time left',
  'too-many-requests': 'the page asked for more than a scan opens',
};

/** what the page asked for and was not given, or what ended all of it, which has no host. */
export interface ScanRefusal extends Omit<Refusal, 'reason'> {
  reason: RefusalReason | Limit;
}

/**
 * a refusal as a visitor is told it. whoever typed the address may have written
 * the page as well, and put any name in it: told apart, "nobody has that name"
 * and "that name points inside" would say which names exist in this network.
 */
export interface ToldRefusal extends ScanRefusal {
  reason: Exclude<ScanRefusal['reason'], 'private-address' | 'unknown-name'>;
}

const told = ({ host, port, reason }: ScanRefusal): ToldRefusal => ({
  ...{ host, port },
  reason: reason === 'private-address' || reason === 'unknown-name' ? 'unreachable' : reason,
});

export interface ScanOptions extends Pick<MeasureOptions, 'onRun' | 'signal'> {
  guard?: GuardOptions;
  profile?: ThrottleProfile;
  runTimeoutMs?: number;
  /** for everything together, from the start of the browser on. */
  timeLimitMs?: number;
  /** what the page and all it sets going may ask for, in all three runs together. */
  maxRequests?: number;
  /** the browser runs in its sandbox, whatever the environment says. only a test on a machine without one asks for less. */
  sandbox?: boolean;
  /** the refusals with their true reasons. for the log of whoever runs this, never for the visitor. */
  onRefusals?: (refusals: readonly ScanRefusal[]) => void;
}

export interface Scan {
  measurement: Measurement;
  /** what the page asked for and was not given. */
  refusals: ToldRefusal[];
}

export const DEFAULT_TIME_LIMIT_MS = 150_000;

/**
 * three runs, on their own: enough to say how far they lie apart, and as short as
 * a measurement can be. what a run may take is 8 MB on the line of mobile-4g.
 */
export async function scan(url: URL, options: ScanOptions = {}): Promise<Scan> {
  const { profile = 'mobile-4g', runTimeoutMs = 45_000, timeLimitMs = DEFAULT_TIME_LIMIT_MS, maxRequests = 3_000, sandbox = true } = options;
  const { onRun, onRefusals } = options;
  const guard = await startGuard(options.guard);
  const over = new AbortController();
  const ended: ScanRefusal[] = [];
  const end = (reason: Limit) => {
    if (over.signal.aborted) return;
    ended.push({ host: '', port: 0, reason });
    over.abort(new Error(ENDED[reason]));
  };
  const clock = setTimeout(() => end('too-slow'), timeLimitMs);
  let asked = 0;
  try {
    const measurement = await measure({
      ...{ url: url.href, profile, pass: 'cold', runs: MINIMUM_RUNS, runTimeoutMs },
      // nobody hears what a shared worker asks for, so there is none.
      browser: { args: [...guard.browserArgs, '--disable-shared-workers'], sandbox },
      signal: AbortSignal.any([over.signal, ...(options.signal === undefined ? [] : [options.signal])]),
      onRequest: () => {
        if ((asked += 1) > maxRequests) end('too-many-requests');
      },
      onRun: (finished, of, failed) => {
        onRun?.(finished, of, failed);
        if (failed) over.abort(new Error('a run before it failed, and a figure takes all three'));
      },
    });
    const refusals = [...guard.refusals, ...ended];
    onRefusals?.(refusals);
    return { measurement, refusals: refusals.map(told) };
  } finally {
    clearTimeout(clock);
    await guard.close();
  }
}
