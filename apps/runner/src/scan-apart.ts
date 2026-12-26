import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { failureMessage } from './measure.js';
import { DEFAULT_TIME_LIMIT_MS, scan, type Scan, type ScanOptions, type ScanRefusal } from './scan.js';

// whoever drives a browser holds in memory what the page makes it say, and a
// page can print without end. here that is a process of its own, which can run
// out of memory without taking a server with it.

type Limits = Pick<ScanOptions, 'profile' | 'runTimeoutMs' | 'timeLimitMs' | 'maxRequests' | 'sandbox'>;
type Order = Limits & { url: string };

type Said =
  | { kind: 'run'; finished: number; of: number; failed: boolean }
  | { kind: 'refusals'; refusals: ScanRefusal[] }
  | { kind: 'done'; scan: Scan }
  | { kind: 'failed'; message: string };

export interface ScannerProcess {
  /** a module that calls `answerOne`. */
  module: string;
  execArgv?: readonly string[];
}

export interface ApartOptions extends Limits, Pick<ScanOptions, 'onRun' | 'onRefusals' | 'signal'> {
  scanner: ScannerProcess;
  /** of that process. the browser beside it takes what it takes. */
  memoryMb?: number;
  /** how long it may take to end, once it is over or was told to stop. */
  graceMs?: number;
  /** its folder could not be removed. what the scan found stands all the same. */
  onLeftover?: (folder: string, error: Error) => void;
}

const MOST_CHARACTERS = 2_000_000;

/** what node and chromium need to know of this machine. the rest of the environment is not for a stranger's page to be near. */
const PASSED_ON = [
  ...['PATH', 'HOME', 'LANG', 'LC_ALL', 'XDG_CACHE_HOME', 'FONTCONFIG_FILE', 'FONTCONFIG_PATH', 'LD_LIBRARY_PATH'],
  ...['SystemRoot', 'USERPROFILE', 'LOCALAPPDATA'],
  ...['PLAYWRIGHT_BROWSERS_PATH', 'BALISE_IMAGE_DIGEST', 'BALISE_REGION'],
];

function surroundings(folder: string): NodeJS.ProcessEnv {
  const known = PASSED_ON.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  return {
    ...Object.fromEntries(known),
    ...{ TMPDIR: folder, TEMP: folder, TMP: folder },
    // without it playwright does not tell what a service worker asks for, and the limit would not count it.
    PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS: '1',
  };
}

/** five looks a second. */
const QUIET_LOOKS = 15;

/**
 * a browser that lost the process it belonged to closes by itself, once it gets
 * to notice, and makes its folder again to write its profile. so the folder has
 * to stay away for three seconds.
 */
async function remove(folder: string, orphaned: boolean, patienceMs: number): Promise<void> {
  const away = () => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await away();
  const end = performance.now() + patienceMs;
  for (let quiet = orphaned ? 0 : QUIET_LOOKS; quiet < QUIET_LOOKS; quiet += 1) {
    await pause(200);
    if (!existsSync(folder)) continue;
    if (performance.now() > end) throw new Error('something keeps writing into it');
    await away();
    quiet = -1;
  }
}

export async function scanApart(url: URL, options: ApartOptions): Promise<Scan> {
  const { scanner, memoryMb = 512, graceMs = 10_000, onRun, onRefusals, onLeftover, signal, ...limits } = options;
  signal?.throwIfAborted();
  // a browser that is not given the time to clean up leaves its profile behind. it goes with this folder.
  const folder = await mkdtemp(join(tmpdir(), 'balise-scan-'));
  let orphaned = false;
  try {
    const child = fork(scanner.module, [], {
      execArgv: [...(scanner.execArgv ?? []), `--max-old-space-size=${memoryMb}`],
      env: surroundings(folder),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    });
    child.on('error', () => {});
    const killIn = (ms: number) => setTimeout(() => child.kill('SIGKILL'), ms);
    let patience = killIn((limits.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS) + graceMs);
    const hurry = () => {
      clearTimeout(patience);
      patience = killIn(graceMs);
    };
    const stop = () => {
      if (child.connected) child.disconnect();
      hurry();
    };

    let outcome: Extract<Said, { kind: 'done' | 'failed' }> | undefined;
    let complaint = '';
    // the reason comes first, and pages of addresses after it.
    child.stderr!.setEncoding('utf8').on('data', (text: string) => (complaint = (complaint + text).slice(0, 4_000)));
    child.on('message', (said: Said) => {
      if (said.kind === 'run') return onRun?.(said.finished, said.of, said.failed);
      if (said.kind === 'refusals') return onRefusals?.(said.refusals);
      outcome = said;
      hurry();
    });

    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    else child.send({ url: url.href, ...limits } satisfies Order, () => {});
    try {
      const [code, killed] = (await once(child, 'exit')) as [number | null, string | null];
      // one that ends in order has closed its browser before.
      orphaned = code !== 0;
      signal?.throwIfAborted();
      if (outcome?.kind === 'done') return outcome.scan;
      if (outcome?.kind === 'failed') throw new Error(outcome.message);
      // its last words can arrive after it is gone.
      if (!child.stderr!.readableEnded) await once(child.stderr!, 'end', { signal: AbortSignal.timeout(1_000) }).catch(() => {});
      const why = /^(?:FATAL ERROR|\w*Error)\b.*$/m.exec(complaint)?.[0] ?? 'it did not say why';
      throw new Error(`the process of the scan ended with ${killed ?? code}: ${why}`);
    } finally {
      clearTimeout(patience);
      signal?.removeEventListener('abort', stop);
    }
  } finally {
    await remove(folder, orphaned, graceMs).catch((error: Error) => onLeftover?.(folder, error));
  }
}

/** the other side: opens the one address it is given, says what came of it, and ends. */
export function answerOne(confined: ScanOptions = {}): void {
  const alone = new AbortController();
  process.once('disconnect', () => alone.abort());
  const say = (said: Said) =>
    new Promise<void>((resolve) => {
      if (process.connected) process.send!(said, undefined, undefined, () => resolve());
      else resolve();
    });

  process.once('message', async ({ url, ...limits }: Order) => {
    try {
      const found = await scan(new URL(url), {
        ...limits,
        ...confined,
        signal: alone.signal,
        onRun: (finished, of, failed) => void say({ kind: 'run', finished, of, failed }),
        onRefusals: (refusals) => void say({ kind: 'refusals', refusals: [...refusals] }),
      });
      const { length } = JSON.stringify(found);
      if (length > MOST_CHARACTERS) throw new Error(`what came of it takes ${length} characters`);
      await say({ kind: 'done', scan: found });
    } catch (error) {
      await say({ kind: 'failed', message: failureMessage(error).slice(0, 500) });
    }
    if (process.connected) process.disconnect();
  });
}
