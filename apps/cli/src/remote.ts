import { adopt, verifyEntries } from '@balise/ledger';
import type { FileRegister } from '@balise/ledger/file';
import { LedgerEntry, OrganizationId, Sha256 } from '@balise/schemas';
import { readRegister } from '@balise/evidence';
import { fill, fillCount } from '@balise/i18n';
import { z } from 'zod';
import { UsageError, type Session } from './io.js';

/** a server that keeps the register, and the token that says whose. */
export interface Remote {
  url: URL;
  token: string;
}

const Position = z.object({ sequence: z.number().int().nonnegative(), entryHash: Sha256 });
type Position = z.infer<typeof Position>;

const Held = z.object({
  organization: OrganizationId,
  head: Position.nullable(),
  /** absent for a token that may only add. */
  entries: z.array(LedgerEntry).optional(),
});

/** where the register ends, after a push that went in and after one that did not. */
const Ends = z.object({ head: Position.nullable() });
const Refusal = z.object({ error: z.string() });

/** what a push of more than one entry holds at most. it has a minute to get there, over whatever line there is. */
const BATCH = { entries: 50, bytes: 4_000_000 };
const ATTEMPTS = 8;
/** past the end of any register: for whoever only wants to know whose it is and where it ends. */
const NOTHING = Number.MAX_SAFE_INTEGER;

/** both or neither. the token goes over https, or stays on this machine. */
export function remoteOf({ io, t }: Session): Remote | null {
  const { BALISE_SERVER: address, BALISE_TOKEN: token } = io.env;
  const { errors } = t.cli;
  if (!address && !token) return null;
  if (!address || !token) throw new UsageError(errors.halfRemote);
  const url = URL.parse(address);
  const here = url !== null && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url === null || !(url.protocol === 'https:' || (url.protocol === 'http:' && here))) {
    throw new UsageError(fill(errors.badServer, { address }));
  }
  return { url, token };
}

export interface Client {
  held: (after: number) => Promise<z.infer<typeof Held>>;
  /** null once the entries are in. the place the register ends at now, when they do not go on from there. */
  push: (entries: readonly LedgerEntry[], captures: Record<string, unknown>) => Promise<{ head: Position | null } | null>;
  capture: (digest: Sha256) => Promise<unknown>;
  putFile: (name: string, text: string) => Promise<void>;
}

/** why there was no answer. what fetch says itself is "fetch failed", and the reason is one level down. */
function reasonOf(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : (error as Error);
  return (cause as NodeJS.ErrnoException).code ?? cause.message;
}

interface Heard {
  status: number;
  text: string;
}

export function connect({ t }: Session, { url, token }: Remote): Client {
  const { errors } = t.cli;
  const server = url.origin;
  /** a proxy, or the page a network asks to sign in on, answers in the server's place, and not in its words. */
  const read = <T>(shape: z.ZodType<T>, { status, text }: Heard): T => {
    try {
      return shape.parse(JSON.parse(text));
    } catch {
      throw new UsageError(fill(errors.notBalise, { server, status }));
    }
  };
  const ask = async (path: string, init: { method?: string; body?: string; type?: string } = {}, attempt = 1): Promise<Heard> => {
    let response: Response;
    let text: string;
    try {
      response = await fetch(new URL(path, url), {
        method: init.method ?? 'GET',
        headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { 'content-type': init.type ?? 'application/json' }) },
        ...(init.body === undefined ? {} : { body: init.body }),
        // the token is for this server, wherever it says to go.
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      text = await response.text();
    } catch (error) {
      throw new UsageError(fill(errors.serverSilent, { server, reason: reasonOf(error) }));
    }
    const { status } = response;
    if (response.ok || status === 409) return { status, text };
    if (status === 429 && attempt < ATTEMPTS) {
      const seconds = Math.min(Number(response.headers.get('retry-after') ?? 1), 60);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1_000));
      return ask(path, init, attempt + 1);
    }
    const { error } = read(Refusal, { status, text });
    const known = errors.server as Record<string, string>;
    throw new UsageError(fill(known[error] ?? errors.server.other, { server, code: error }));
  };

  return {
    held: async (after) => read(Held, await ask(`/api/register?after=${after}`)),
    push: async (entries, captures) => {
      const heard = await ask('/api/register', { method: 'POST', body: JSON.stringify({ entries, captures }) });
      const ends = read(Ends, heard);
      return heard.status === 409 ? ends : null;
    },
    capture: async (digest) => read(z.unknown(), await ask(`/api/captures/${digest}`)),
    putFile: async (name, text) => {
      const heard = await ask(`/api/files/${name}`, { method: 'PUT', body: text, type: 'text/plain; charset=utf-8' });
      if (heard.status !== 204) throw new UsageError(fill(errors.notBalise, { server, status: heard.status }));
    },
  };
}

/** the captures some entries name, out of the folder they were kept in when they were taken. */
async function capturesOf(entries: readonly LedgerEntry[], folder: FileRegister): Promise<Record<string, unknown>> {
  const digests = readRegister(entries).sessions.flatMap(({ value }) => value.runs.map(({ capture }) => capture));
  return Object.fromEntries(await Promise.all(digests.map(async (digest) => [digest, await folder.getCapture(digest)] as const)));
}

/**
 * a register that lives on a server, with a copy of it in the folder. nothing
 * is recorded here that the server does not have: an entry is written against
 * the place its register ends at, and written again when someone was faster.
 */
export function openRemoteRegister(session: Session, remote: Remote, copy: FileRegister): FileRegister {
  const { t, locale } = session;
  const { errors } = t.cli;
  const server = remote.url.origin;
  const client = connect(session, remote);

  /** brings the copy up to the server's register, and gives the place where that ends. */
  const follow = async () => {
    const owner = await copy.owner();
    const last = owner === undefined ? undefined : await copy.head(owner);
    const { organization, head, entries } = await client.held(last?.sequence ?? -1);
    if (owner !== undefined && owner !== organization) throw new UsageError(fill(errors.otherOwner, { owner, organization }));
    if (entries === undefined) return { head, readable: false };
    const ahead = (last?.sequence ?? -1) - (head?.sequence ?? -1);
    if (ahead > 0) {
      const there = head === null ? undefined : (await copy.read(organization, head.sequence))[0]?.entryHash;
      throw new UsageError(there === head?.entryHash ? fillCount(locale, errors.notPushed, ahead, { server }) : fill(errors.registersDiffer, { server }));
    }
    if (verifyEntries(entries, organization).status === 'broken') throw new UsageError(fill(errors.brokenThere, { server }));
    const joined = entries.length === 0 ? last?.entryHash === head?.entryHash : (await adopt(copy, organization, entries)).status === 'added';
    if (!joined) throw new UsageError(fill(errors.registersDiffer, { server }));
    return { head, readable: true };
  };
  const followed = async () => {
    const { readable } = await follow();
    if (!readable) throw new UsageError(errors.cannotRead);
  };

  return {
    owner: async () => (await client.held(NOTHING)).organization,
    head: async (organization) => {
      await followed();
      return copy.head(organization);
    },
    read: async (organization, from) => {
      await followed();
      return copy.read(organization, from);
    },
    putCapture: copy.putCapture,
    getCapture: async (digest) => {
      const here = await copy.getCapture(digest);
      if (here !== undefined) return here;
      // filed under what it hashes to, so a capture that is not the one asked for is not found.
      await copy.putCapture(await client.capture(digest));
      return copy.getCapture(digest);
    },
    extend: async (organization, next) => {
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const { head, readable } = await follow();
        const entries = next(head ?? undefined);
        if ((await client.push(entries, await capturesOf(entries, copy))) === null) {
          if (readable) await adopt(copy, organization, entries);
          return entries;
        }
      }
      throw new UsageError(fill(errors.tooBusy, { server }));
    },
  };
}

/** sends what a folder recorded on its own to a server whose register it goes on from. */
export async function pushAll(session: Session, remote: Remote, copy: FileRegister): Promise<{ sent: number; head: Position | null }> {
  const { errors } = session.t.cli;
  const server = remote.url.origin;
  const client = connect(session, remote);
  const { organization, head } = await client.held(NOTHING);
  const owner = await copy.owner();
  if (owner === undefined) return { sent: 0, head };
  if (owner !== organization) throw new UsageError(fill(errors.otherOwner, { owner, organization }));
  const entries = await copy.read(owner);
  const at = head === null ? -1 : entries.findIndex(({ entryHash }) => entryHash === head.entryHash);
  if (head !== null && at === -1) throw new UsageError(fill(errors.registersDiffer, { server }));

  const rest = entries.slice(at + 1);
  for (let from = 0; from < rest.length; ) {
    let batch: LedgerEntry[] = [];
    let captures: Record<string, unknown> = {};
    let bytes = 0;
    while (from + batch.length < rest.length && batch.length < BATCH.entries) {
      const entry = rest[from + batch.length]!;
      const named = await capturesOf([entry], copy);
      bytes += Buffer.byteLength(JSON.stringify([entry, named]));
      if (batch.length > 0 && bytes > BATCH.bytes) break;
      batch = [...batch, entry];
      captures = { ...captures, ...named };
    }
    if ((await client.push(batch, captures)) !== null) {
      throw new UsageError(from === 0 ? fill(errors.registersDiffer, { server }) : fillCount(session.locale, errors.overtaken, from, { server }));
    }
    from += batch.length;
  }
  const last = entries.at(-1)!;
  return { sent: rest.length, head: { sequence: last.sequence, entryHash: last.entryHash } };
}
