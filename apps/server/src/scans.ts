import { randomBytes } from 'node:crypto';
import { buildSession, type Session } from '@balise/evidence';
import { canonicalise, sha256 } from '@balise/ledger';
import { MINIMUM_RUNS } from '@balise/measure-core';
import { readAddress, recordedUrl, type Scan, type ScanOptions, type ToldRefusal } from '@balise/runner';
import type { RawCapture } from '@balise/schemas';
import { Problem, store, type Stored } from './http.js';
import { limiter } from './limits.js';
import { plainLog, type Log } from './log.js';

/** what came of a scan. nothing in it says who asked, and nobody wrote that down. */
export interface ScanReport {
  state: 'done';
  /** in the shape of a recorded session, and recorded nowhere. */
  session: Session;
  captures: Record<string, RawCapture>;
  /** what the page asked for and was not given. */
  refused: Pick<ToldRefusal, 'host' | 'reason'>[];
}

export type ScanProgress = { state: 'waiting'; ahead: number } | { state: 'running'; finished: number; of: number } | { state: 'failed' };

export interface Scans {
  /** how long a report is there once it is made. the page about scans says this number. */
  readonly keptMinutes: number;
  /** `asker` counts against a limit and goes no further. the number it gives back is the only way to the scan. */
  ask(typed: string, asker: string): { id: string };
  /** null when there is no such scan, or none any more. */
  read(id: string): ScanProgress | Stored | null;
  /** takes a scan out of the queue, stops it, or forgets what came of it. false when there was none. */
  forget(id: string): boolean;
  close(): Promise<void>;
}

export type Visit = (url: URL, options: Pick<ScanOptions, 'onRun' | 'onRefusals' | 'signal'>) => Promise<Scan>;

export interface ScansOptions {
  /** what a session is signed with. */
  tool: string;
  visit: Visit;
  /** for everybody together. */
  mostADay: number;
  now?: () => number;
  /** why something was refused is written here, and told to nobody. */
  log?: Log;
}

interface Job {
  id: string;
  url: URL;
  stop: AbortController;
  at: 'waiting' | Exclude<ScanProgress, { state: 'waiting' }> | Stored;
}

const KEPT_MINUTES = 15;
const MOST_KEPT = 50;
/** a scan takes a minute and a half at most, so whoever is last waits less than ten minutes. */
const MOST_WAITING = 5;
const DAY_MS = 86_400_000;

/** one queue for everybody and one scan at a time: two measurements side by side measure each other. */
export function openScans({ tool, visit, mostADay, now = Date.now, log: write = () => {} }: ScansOptions): Scans {
  const log = plainLog(write);
  const jobs = new Map<string, Job>();
  const asked = limiter({ burst: 3, seconds: 600 }, now);
  const visited = limiter({ burst: 5, seconds: 600 }, now);
  const today = { day: 0, scans: 0 };
  let turn: Promise<void> = Promise.resolve();

  const waiting = () => [...jobs.values()].filter(({ at }) => at === 'waiting');

  const work = async (job: Job): Promise<void> => {
    // somebody took it back while it waited.
    if (!jobs.has(job.id)) return;
    const name = `scan ${job.id.slice(0, 8)}`;
    job.at = { state: 'running', finished: 0, of: MINIMUM_RUNS };
    try {
      const found = await visit(job.url, {
        signal: job.stop.signal,
        onRun: (finished, of) => {
          job.at = { state: 'running', finished, of };
        },
        onRefusals: (refusals) => {
          for (const { host, port, reason } of refusals) log(`${name}: ${reason}${host === '' ? '' : ` ${host}:${port}`}`);
        },
      });
      job.at = store('application/json; charset=utf-8', Buffer.from(JSON.stringify(await describe(job.url, tool, found))));
    } catch (error) {
      if (!job.stop.signal.aborted) log(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
      job.at = { state: 'failed' };
    }
    setTimeout(() => jobs.delete(job.id), KEPT_MINUTES * 60_000).unref();
    const over = [...jobs.values()].filter(({ at }) => at !== 'waiting');
    if (over.length > MOST_KEPT) jobs.delete(over[0]!.id);
  };

  return {
    keptMinutes: KEPT_MINUTES,
    ask: (typed, asker) => {
      const url = readAddress(typed);
      if (url === null) throw new Problem(422, 'not-an-address');
      // what will not happen costs nobody one of their turns.
      if (waiting().length >= MOST_WAITING) throw new Problem(503, 'too-many-waiting', { wait: 60 });
      const day = Math.floor(now() / DAY_MS);
      if (today.day !== day) Object.assign(today, { day, scans: 0 });
      if (today.scans >= mostADay) throw new Problem(503, 'enough-for-today', { wait: Math.ceil(((day + 1) * DAY_MS - now()) / 1_000) });
      const own = asked.wait(asker);
      if (own > 0) throw new Problem(429, 'too-often', { wait: own });
      // whoever asks, no site is opened more than now and then.
      const theirs = visited.wait(url.hostname);
      if (theirs > 0) throw new Problem(429, 'visited-enough', { wait: theirs });

      today.scans += 1;
      const job: Job = { id: randomBytes(16).toString('hex'), url, stop: new AbortController(), at: 'waiting' };
      jobs.set(job.id, job);
      turn = turn.then(() => work(job));
      return { id: job.id };
    },
    read: (id) => {
      const job = jobs.get(id);
      if (job === undefined) return null;
      return job.at === 'waiting' ? { state: 'waiting', ahead: waiting().indexOf(job) } : job.at;
    },
    forget: (id) => {
      const job = jobs.get(id);
      job?.stop.abort(new Error('nobody wants it any more'));
      return jobs.delete(id);
    },
    close: async () => {
      for (const { stop } of jobs.values()) stop.abort(new Error('the server is closing'));
      jobs.clear();
      await turn;
    },
  };
}

async function describe(url: URL, tool: string, { measurement, refusals }: Scan): Promise<ScanReport> {
  const captures: Record<string, RawCapture> = {};
  const session = await buildSession({
    scenario: { id: 'scan', label: url.hostname, route: url.pathname, url: recordedUrl(url.href), profile: 'mobile-4g', pass: 'cold' },
    measured: measurement,
    source: { tool, commit: null, branch: null },
    putCapture: async (capture) => {
      const digest = sha256(canonicalise(capture));
      captures[digest] = capture;
      return digest;
    },
  });
  const refused = refusals.map(({ host, reason }) => ({ host, reason }));
  return { state: 'done', session, captures, refused: [...new Map(refused.map((one) => [`${one.host} ${one.reason}`, one])).values()] };
}
