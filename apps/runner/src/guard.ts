import { Resolver } from 'node:dns/promises';
import { once } from 'node:events';
import { connect, createServer, isIP, type AddressInfo, type Socket } from 'node:net';
import { isOneOf, isPublicAddress, ownAddresses } from './addresses.js';
import { DICTIONARIES } from './browser.js';

// a browser that opens an address a stranger typed runs whatever that address
// serves, from inside this network. here it reaches the network through one
// door only: a socks proxy that looks a name up once, checks what came back,
// and connects to exactly that.

export type RefusalReason =
  | 'private-address'
  | 'port'
  | 'unknown-name'
  | 'unreachable'
  | 'too-large'
  | 'too-many-connections'
  | 'too-many-names';

export interface Refusal {
  host: string;
  port: number;
  reason: RefusalReason;
}

export interface GuardOptions {
  ports?: readonly number[];
  /** what may go through in all, in both directions, over every connection. */
  maxBytes?: number;
  maxConnections?: number;
  /** how many different names may be looked up. each is looked up once, and keeps its addresses. */
  maxNames?: number;
  maxLookupsAtOnce?: number;
  /** how long a lookup may take, and how long an attempt to connect. */
  patienceMs?: number;
  /** every address a name has. */
  resolve?: (host: string) => Promise<string[]>;
  /** connects to an address that was checked. */
  dial?: (address: string, port: number) => Socket;
  /** the addresses of this machine. */
  own?: () => readonly string[];
}

export interface Guard {
  /** the switches that leave the browser no other way out. */
  browserArgs: readonly string[];
  /** each once, in the order they first happened, and no more than a hundred. */
  refusals: readonly Refusal[];
  close: () => Promise<void>;
}

class Refused extends Error {
  readonly reason: RefusalReason;

  constructor(reason: RefusalReason) {
    super(reason);
    this.reason = reason;
  }
}

const MOST_REFUSALS = 100;
/** what a socks proxy says: open, or not allowed. a page is not told a name nobody has from a name that points inside. */
const [OPEN, REFUSED] = [0, 2];
const answer = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

/**
 * asks the name servers directly. the lookup of the operating system runs on
 * the four threads node has for files as well, and a page can name a hundred
 * hosts whose name server is slow to answer.
 */
async function askNameServers(host: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: 1_500, tries: 2 });
  const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  return answers.flatMap((one) => (one.status === 'fulfilled' ? one.value : []));
}

/** runs at most `most` pieces of work at once, the others in turn. */
function inTurn(most: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running < most) running += 1;
    else await new Promise<void>((begin) => waiting.push(begin));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next === undefined) running -= 1;
      else next();
    }
  };
}

/** the work, or the end of the signal, whichever comes first. */
function until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  const ended = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
  });
  return Promise.race([work, ended]);
}

/** the host and port a socks request asks for, or null while part of it is still on its way. */
function destinationOf(request: Buffer): { host: string; port: number } | null {
  if (request.length < 5) return null;
  const kind = request[3];
  const length = kind === 1 ? 4 : kind === 4 ? 16 : 1 + request[4]!;
  if (request.length < 4 + length + 2) return null;
  const at = request.subarray(4, 4 + length);
  const host =
    kind === 1
      ? at.join('.')
      : kind === 4
        ? Array.from({ length: 8 }, (_, group) => at.readUInt16BE(group * 2).toString(16)).join(':')
        : at.subarray(1).toString('latin1');
  return { host, port: request.readUInt16BE(4 + length) };
}

export async function startGuard(options: GuardOptions = {}): Promise<Guard> {
  const ports = options.ports ?? [80, 443];
  const maxBytes = options.maxBytes ?? 50_000_000;
  const maxNames = options.maxNames ?? 200;
  const patienceMs = options.patienceMs ?? 10_000;
  const resolve = options.resolve ?? askNameServers;
  const dial = options.dial ?? ((address, port) => connect({ host: address, port }));
  const own = options.own ?? ownAddresses;
  const lookUp = inTurn(options.maxLookupsAtOnce ?? 8);
  const names = new Map<string, Promise<string[]>>();
  const refusals = new Map<string, Refusal>();
  const sockets = new Set<Socket>();
  const closing = new AbortController();
  let passed = 0;

  const refuse = (refusal: Refusal) => {
    const key = `${refusal.reason} ${refusal.host}:${refusal.port}`;
    if (refusals.size < MOST_REFUSALS && !refusals.has(key)) refusals.set(key, refusal);
  };
  const keep = (socket: Socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    return socket;
  };
  const closeAll = () => sockets.forEach((socket) => socket.destroy());
  const patience = () => AbortSignal.any([closing.signal, AbortSignal.timeout(patienceMs)]);

  /** a name that did not answer in time has no address, here and for the rest of the visit. */
  const addressesOf = (host: string): Promise<string[]> => {
    const known = names.get(host);
    if (known !== undefined) return known;
    if (names.size >= maxNames) throw new Refused('too-many-names');
    const found = lookUp(() => (closing.signal.aborted ? Promise.resolve([]) : until(patience(), resolve(host)))).catch(() => []);
    names.set(host, found);
    return found;
  };

  const reach = async (host: string, port: number): Promise<Socket> => {
    if (passed > maxBytes) throw new Refused('too-large');
    if (!ports.includes(port)) throw new Refused('port');
    const addresses = isIP(host) === 0 ? await addressesOf(host) : [host];
    if (addresses.length === 0) throw new Refused('unknown-name');
    // a name with one foot inside is not followed to the other.
    const mine = own();
    if (!addresses.every((address) => isPublicAddress(address) && !isOneOf(address, mine))) throw new Refused('private-address');
    for (const address of addresses) {
      if (closing.signal.aborted) break;
      const socket = keep(dial(address, port));
      try {
        await once(socket, 'connect', { signal: patience() });
        return socket;
      } catch {
        socket.destroy();
      }
    }
    throw new Refused('unreachable');
  };

  const serve = async (client: Socket, { host, port }: { host: string; port: number }) => {
    try {
      const upstream = await reach(host, port);
      if (client.destroyed) return void upstream.destroy();
      client.write(answer(OPEN));
      const count = (chunk: Buffer) => {
        const before = passed;
        passed += chunk.length;
        if (passed <= maxBytes) return;
        if (before <= maxBytes) refuse({ host, port, reason: 'too-large' });
        closeAll();
      };
      upstream.on('data', count);
      client.on('data', count);
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroySoon());
      client.pipe(upstream).pipe(client);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refuse({ host, port, reason: error.reason });
      client.end(answer(REFUSED));
    }
  };

  const server = createServer((client) => {
    keep(client);
    let greeted = false;
    let seen: Buffer = Buffer.alloc(0);
    const listen = (chunk: Buffer) => {
      seen = Buffer.concat([seen, chunk]);
      if (!greeted) {
        if (seen.length < 2 || seen.length < 2 + seen[1]!) return;
        if (seen[0] !== 5) return void client.destroy();
        seen = seen.subarray(2 + seen[1]!);
        greeted = true;
        client.write(Buffer.from([5, 0]));
      }
      // 1 is "connect". the protocol has two more, and a browser uses neither.
      if (seen.length > 1 && seen[1] !== 1) return void client.destroy();
      const destination = destinationOf(seen);
      if (destination === null) return;
      client.off('data', listen);
      client.pause();
      void serve(client, destination);
    };
    client.on('data', listen);
  });
  server.maxConnections = options.maxConnections ?? 100;
  server.on('drop', () => refuse({ host: '', port: 0, reason: 'too-many-connections' }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  return {
    browserArgs: [
      `--proxy-server=socks5://127.0.0.1:${port}`,
      // chromium goes to its own machine without asking a proxy, unless it is told not to.
      // its dictionary is no wish of the page, so it goes past this door, to the rule below.
      `--proxy-bypass-list=<-loopback>;${DICTIONARIES}`,
      // names are looked up here and nowhere else, not even ahead of time.
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-quic',
    ],
    get refusals() {
      return [...refusals.values()];
    },
    close: async () => {
      closing.abort();
      closeAll();
      server.close();
      await once(server, 'close');
    },
  };
}
