import { mkdir, open, readFile, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { LedgerEntry, Sha256, type OrganizationId } from '@balise/schemas';
import { canonicalise } from './canonical.js';
import { sha256 } from './hash.js';
import type { LedgerStore } from './store.js';

/** where a register is, in the folder of the service it is about. */
export const REGISTER_FOLDER = '.balise';

const LOCK_WAIT_MS = 10_000;
const TAIL_BYTES = 65_536;

/**
 * one organisation's register in a folder: `register.ndjson`, one entry per
 * line and only ever appended to, and `captures/`, each capture under the
 * sha-256 of its own content.
 */
export interface FileRegister extends LedgerStore {
  /** the organisation the register belongs to, from its first entry. */
  owner(): Promise<OrganizationId | undefined>;
  /** stores a capture and returns its digest. storing it twice changes nothing. */
  putCapture(capture: unknown): Promise<Sha256>;
  /** undefined when it is not here. throws when what is here is not what the digest names. */
  getCapture(digest: Sha256): Promise<unknown>;
}

export class RegisterDamaged extends Error {
  override name = 'RegisterDamaged';
}

export function openFileRegister(folder: string): FileRegister {
  const path = join(folder, 'register.ndjson');
  const captures = join(folder, 'captures');
  // one append at a time from here, so that the lock file is only ever fought
  // over by other processes.
  let turn: Promise<unknown> = Promise.resolve();

  const belongsTo = (organizationId: OrganizationId, entry: LedgerEntry | undefined) => {
    if (entry !== undefined && entry.organizationId !== organizationId) {
      throw new Error(`the register in ${folder} belongs to ${entry.organizationId}, not to ${organizationId}`);
    }
    return entry;
  };

  const readAll = async (): Promise<LedgerEntry[]> => {
    const text = await textOf(path);
    if (text === undefined || text === '') return [];
    const lines = text.split('\n');
    if (lines.pop() !== '') throw cutShort(path, lines.length + 1);
    return lines.map((line, index) => parseLine(path, line, index + 1));
  };

  const last = async (): Promise<LedgerEntry | undefined> => {
    const line = await lastLine(path);
    return line === undefined ? undefined : parseLine(path, line, 'last');
  };

  return {
    owner: async () => (await readAll())[0]?.organizationId,
    head: async (organizationId) => belongsTo(organizationId, await last()),
    read: async (organizationId, fromSequence = 0) => {
      const entries = await readAll();
      belongsTo(organizationId, entries[0]);
      return entries.filter((entry) => entry.sequence >= fromSequence);
    },
    extend: (organizationId, next) => {
      const appended = turn.then(async () => {
        await mkdir(folder, { recursive: true });
        return withLock(`${path}.lock`, async () => {
          const entries = next(belongsTo(organizationId, await last()));
          if (entries.length === 0) return entries;
          const file = await open(path, 'a');
          try {
            await file.appendFile(entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
            await file.sync();
          } finally {
            await file.close();
          }
          return entries;
        });
      });
      turn = appended.catch(() => undefined);
      return appended;
    },
    putCapture: async (capture) => {
      const text = canonicalise(capture);
      const digest = sha256(text);
      const target = join(captures, `${digest}.json`);
      if (await exists(target)) return digest;
      await mkdir(captures, { recursive: true });
      // renamed into place, so a capture is either all there or not there.
      const partial = join(captures, `.${randomUUID()}.partial`);
      const file = await open(partial, 'wx');
      try {
        await file.writeFile(text);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(partial, target);
      return digest;
    },
    getCapture: async (digest) => {
      // parsed first: a digest is part of a path here.
      const target = join(captures, `${Sha256.parse(digest)}.json`);
      const text = await textOf(target);
      if (text === undefined) return undefined;
      if (sha256(text) !== digest) throw new RegisterDamaged(`${target} is not the capture its name says it is`);
      return JSON.parse(text);
    },
  };
}

function parseLine(path: string, line: string, number: number | 'last'): LedgerEntry {
  const where = number === 'last' ? `the last line of ${path}` : `line ${number} of ${path}`;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new RegisterDamaged(`${where} is not json`);
  }
  const parsed = LedgerEntry.safeParse(value);
  if (!parsed.success) {
    throw new RegisterDamaged(`${where} is not a register entry: ${parsed.error.issues[0]!.path.join('.')}`);
  }
  return parsed.data;
}

function cutShort(path: string, line: number | 'last'): RegisterDamaged {
  return new RegisterDamaged(
    `line ${line} of ${path} was cut short while it was being written. nothing was told it had been recorded: delete that unfinished line and record it again`,
  );
}

/** the last complete line, read from the end so that a long register stays cheap to extend. */
async function lastLine(path: string): Promise<string | undefined> {
  let file: FileHandle;
  try {
    file = await open(path, 'r');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
  try {
    const { size } = await file.stat();
    if (size === 0) return undefined;
    for (let length = Math.min(TAIL_BYTES, size); ; length = Math.min(length * 4, size)) {
      const buffer = Buffer.alloc(length);
      await file.read(buffer, 0, length, size - length);
      if (buffer[length - 1] !== 0x0a) throw cutShort(path, 'last');
      const start = buffer.lastIndexOf(0x0a, length - 2);
      if (start !== -1 || length === size) return buffer.subarray(start + 1, length - 1).toString('utf8');
    }
  } finally {
    await file.close();
  }
}

async function withLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  let holder: string | null = null;
  let since = Date.now();
  for (;;) {
    try {
      const lock = await open(path, 'wx');
      await lock.writeFile(`${process.pid} ${randomUUID()}`);
      await lock.close();
      break;
    } catch (error) {
      if (!isCode(error, 'EEXIST') && !isLeaving(error)) throw error;
      // a lock that changed hands belongs to a busy register, not to a process that died.
      const now = await holderOf(path);
      if (now !== holder) [holder, since] = [now, Date.now()];
      if (holder !== null && Date.now() - since > LOCK_WAIT_MS) {
        throw new Error(
          `process ${holder.split(' ')[0]} has held ${path} for ${LOCK_WAIT_MS / 1000} seconds. if it is no longer running, delete that file`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
    }
  }
  try {
    return await work();
  } finally {
    await rm(path, { force: true });
  }
}

async function holderOf(lock: string): Promise<string | null> {
  try {
    return (await textOf(lock)) ?? null;
  } catch (error) {
    if (isLeaving(error)) return null;
    throw error;
  }
}

/** what windows answers for a file that is being deleted. */
const isLeaving = (error: unknown) => isCode(error, 'EPERM') || isCode(error, 'EBUSY');
const isCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException).code === code;
const isMissing = (error: unknown) => isCode(error, 'ENOENT');

async function textOf(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
