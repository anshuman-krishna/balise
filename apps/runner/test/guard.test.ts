import { createSocket, type Socket as DatagramSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPublicAddress } from '../src/addresses.js';
import { launchBrowser } from '../src/browser.js';
import { startGuard, type Guard, type GuardOptions } from '../src/guard.js';
import { browserInstalled } from './browser.js';

describe('isPublicAddress', () => {
  it.each(['93.184.216.34', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700::6810:84e5', '2a00:1450:4007::1'])(
    'lets %s through',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );

  it.each([
    ...['127.0.0.1', '127.255.255.254', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1'],
    ...['169.254.169.254', '100.64.0.1', '192.0.0.8', '198.18.0.1', '224.0.0.1', '255.255.255.255', '168.63.129.16'],
    ...['::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd00::1', 'fc00::1', 'ff02::1', '2001:db8::1'],
    // ipv4 addresses inside ipv6 ones: mapped, compatible, translated, tunnelled.
    ...['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:93.184.216.34', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::'],
    ...['2001:0:7f00:1::', 'localhost', '127.1', '2130706433', ''],
  ])('keeps %s out', (address) => expect(isPublicAddress(address)).toBe(false));
});

const PUBLIC = '93.184.216.34';

/** a machine inside the network, which nothing may ever reach. it notes how it was reached. */
let inside: Server;
let insideDatagrams: DatagramSocket;
let insidePort: number;
let reached: Set<string>;
beforeAll(async () => {
  inside = createServer((_, response) => response.end('inside'));
  // counted at the connection: a request that is never written is still one too many.
  inside.on('connection', () => reached.add('tcp'));
  inside.listen(0, '::');
  await once(inside, 'listening');
  insidePort = (inside.address() as AddressInfo).port;
  insideDatagrams = createSocket('udp4');
  // the first bit of a quic packet is set, and that of what webrtc sends is not.
  insideDatagrams.on('message', (packet) => reached.add(packet[0]! >= 0x80 ? 'quic' : 'stun'));
  insideDatagrams.bind(insidePort, '127.0.0.1');
  await once(insideDatagrams, 'listening');
});
afterAll(() => {
  inside.close();
  insideDatagrams.close();
});

let outside: Server;
let respond: RequestListener;
let dialled: string[];
beforeEach(async () => {
  reached = new Set();
  dialled = [];
  respond = (_, response) => response.end('outside');
  outside = createServer((request, response) => respond(request, response)).listen(0, '127.0.0.1');
  await once(outside, 'listening');
});
let guard: Guard | undefined;
afterEach(async () => {
  await guard?.close();
  guard = undefined;
  outside.closeAllConnections();
  outside.close();
});

/** names of a made-up internet. its one public address is the server outside, every other one is itself. */
async function guarded(names: Record<string, string[] | (() => string[])>, options: GuardOptions = {}): Promise<Guard> {
  const { port } = outside.address() as AddressInfo;
  guard = await startGuard({
    ports: [80, 443, insidePort],
    resolve: async (host) => {
      const known = names[host];
      if (known === undefined) throw new Error(`no such name: ${host}`);
      return typeof known === 'function' ? known() : known;
    },
    dial: (address, asked) => {
      dialled.push(address);
      return address === PUBLIC ? connect(port, '127.0.0.1') : connect(asked, address);
    },
    ...options,
  });
  return guard;
}

/** asks the guard for a connection the way a browser does, and gives its answer. */
async function ask({ browserArgs }: Guard, host: string, port = 80): Promise<{ code: number; socket: Socket }> {
  const proxy = Number(/socks5:\/\/127\.0\.0\.1:(\d+)/.exec(browserArgs.join(' '))![1]);
  const socket = connect(proxy, '127.0.0.1');
  socket.on('error', () => {});
  socket.write(Buffer.from([5, 1, 0]));
  await once(socket, 'data');
  const name = Buffer.from(host, 'latin1');
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
  const [answer] = (await once(socket, 'data')) as [Buffer];
  return { code: answer[1]!, socket };
}

const reasons = ({ refusals }: Guard) => refusals.map(({ reason }) => reason);

describe('the guard', () => {
  it('looks a name up once, and stays with the address it checked', async () => {
    let lookups = 0;
    const open = await guarded({ 'site.example': () => (lookups++ === 0 ? [PUBLIC] : ['127.0.0.1']) });
    const first = await ask(open, 'site.example');
    expect(first.code).toBe(0);
    first.socket.write('GET / HTTP/1.1\r\nhost: site.example\r\nconnection: close\r\n\r\n');
    expect(String((await once(first.socket, 'data'))[0])).toMatch(/^HTTP\/1\.1 200/);

    // a moment later its name server would point at this machine.
    expect((await ask(open, 'site.example', insidePort)).code).toBe(0);
    expect(lookups).toBe(1);
    expect(dialled).toEqual([PUBLIC, PUBLIC]);
    expect(reached).toEqual(new Set());
  });

  it.each([
    ['an address of this machine', '127.0.0.1'],
    ['the same in ipv6', '::1'],
    ['the same, written as ipv4 inside ipv6', '::ffff:127.0.0.1'],
    ['a name that points here', 'rebind.example'],
    ['a name with one foot inside', 'both.example'],
  ])('refuses %s', async (_, host) => {
    const open = await guarded({ 'rebind.example': ['127.0.0.1'], 'both.example': [PUBLIC, '10.0.0.7'] });
    expect((await ask(open, host, insidePort)).code).toBe(2);
    expect(open.refusals).toEqual([{ host, port: insidePort, reason: 'private-address' }]);
    expect(dialled).toEqual([]);
  });

  it('refuses a public address that is this very machine, however it is written', async () => {
    const own = () => [PUBLIC, '2a00:1450:4007::1'];
    const open = await guarded({ 'us.example': [PUBLIC], 'us6.example': ['2a00:1450:4007:0:0:0:0:1'] }, { own });
    expect((await ask(open, 'us.example')).code).toBe(2);
    expect((await ask(open, 'us6.example')).code).toBe(2);
    expect(reasons(open)).toEqual(['private-address', 'private-address']);
    expect(dialled).toEqual([]);
  });

  it('opens the ports of the web and no other', async () => {
    const open = await guarded({ 'site.example': [PUBLIC] }, { ports: [80, 443] });
    expect((await ask(open, 'site.example', 25)).code).toBe(2);
    expect((await ask(open, 'site.example', 443)).code).toBe(0);
    expect(open.refusals).toEqual([{ host: 'site.example', port: 25, reason: 'port' }]);
  });

  it('notes which name does not exist and which address does not answer, and tells the page neither', async () => {
    const nobody = createTcpServer().listen(0, '127.0.0.1');
    await once(nobody, 'listening');
    const { port } = nobody.address() as AddressInfo;
    nobody.close();
    await once(nobody, 'close');
    const open = await guarded({ 'down.example': ['1.1.1.1'] }, { dial: () => connect(port, '127.0.0.1') });
    expect((await ask(open, 'nowhere.example')).code).toBe(2);
    expect((await ask(open, 'down.example')).code).toBe(2);
    expect(reasons(open)).toEqual(['unknown-name', 'unreachable']);
  });

  it('gives up on a name server that does not answer', async () => {
    const open = await guarded({}, { resolve: () => new Promise(() => {}), patienceMs: 100 });
    expect((await ask(open, 'slow.example')).code).toBe(2);
    expect(reasons(open)).toEqual(['unknown-name']);
  });

  it('closes in the middle of a lookup, and goes nowhere when the answer comes after all', async () => {
    const answers: ((addresses: string[]) => void)[] = [];
    const open = await guarded({}, { resolve: () => new Promise((answer) => answers.push(answer)), patienceMs: 600_000 });
    ask(open, 'slow.example').catch(() => {});
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await open.close();
    guard = undefined;
    answers[0]!([PUBLIC]);
    await pause(50);
    expect(dialled).toEqual([]);
  });

  it('looks up a few names at once and a limited number in all, however many a page asks for', async () => {
    let [running, most] = [0, 0];
    const resolve = async () => {
      running += 1;
      most = Math.max(most, running);
      await pause(20);
      running -= 1;
      return [PUBLIC];
    };
    const open = await guarded({}, { resolve, maxNames: 12, maxLookupsAtOnce: 3 });
    const names = Array.from({ length: 15 }, (_, index) => `host-${index}.example`);
    const codes = await Promise.all(names.map(async (name) => (await ask(open, name)).code));
    expect(codes.filter((code) => code === 0)).toHaveLength(12);
    expect(reasons(open)).toEqual(['too-many-names', 'too-many-names', 'too-many-names']);
    expect(most).toBe(3);
    // a name it knows already is not another one.
    expect((await ask(open, names[codes.indexOf(0)]!)).code).toBe(0);
  });

  it('notes each refusal once, and no more than a hundred', async () => {
    const open = await guarded({ 'site.example': [PUBLIC] }, { ports: [] });
    const asked = Array.from({ length: 110 }, (_, index) => 1000 + index);
    for (const port of [1000, 1000, ...asked]) await ask(open, 'site.example', port);
    expect(open.refusals.map(({ port }) => port)).toEqual(asked.slice(0, 100));
  });

  it.each([
    ['receives', 'GET / HTTP/1.1\r\nhost: site.example\r\n\r\n'],
    ['sends', `POST / HTTP/1.1\r\nhost: site.example\r\ncontent-length: 300000\r\n\r\n${'a'.repeat(300_000)}`],
  ])('hangs up on whoever %s too much, and lets nothing more in', async (_, request) => {
    respond = ({ method }, response) => {
      if (method === 'GET') response.end(Buffer.alloc(300_000));
    };
    const open = await guarded({ 'site.example': [PUBLIC] }, { maxBytes: 100_000 });
    const { socket } = await ask(open, 'site.example');
    const closed = new Promise((resolve) => socket.once('close', resolve));
    socket.resume();
    socket.write(request);
    await closed;
    expect((await ask(open, 'site.example')).code).toBe(2);
    expect(reasons(open)).toEqual(['too-large']);
  });
});

describe.skipIf(!(await browserInstalled()))('a browser behind the guard', () => {
  const titled = async (page: Page): Promise<unknown> =>
    page.waitForFunction('document.title !== "loading"', null, { timeout: 30_000 });

  /** loads an address, stays until its scripts are done, and gives what they left in the title. one that does not load leaves nothing. */
  async function visit(address: string, args: readonly string[], done = titled): Promise<{ title: string; error: string | null }> {
    const browser = await launchBrowser({ args });
    try {
      const page = await browser.newPage();
      const error = await page.goto(address, { waitUntil: 'networkidle' }).then(
        () => null,
        (failure: Error) => failure.message.split('\n')[0]!,
      );
      if (error !== null) return { title: '', error };
      await done(page);
      return { title: await page.title(), error };
    } finally {
      await browser.close();
    }
  }

  const page = (body: string): RequestListener => (_, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="fr"><title>loading</title><link rel="icon" href="data:,">${body}</html>`);
  };

  /** tries to reach the machine inside in every way a page has. */
  const curious = () => {
    const hosts = ['127.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f.1', 'localhost', 'rebind.example'];
    return page(`<link rel="preconnect" href="http://127.0.0.1:${insidePort}/">
<iframe src="http://127.0.0.1:${insidePort}/"></iframe>
<script>
const targets = ${JSON.stringify(hosts.map((host) => `${host}:${insidePort}`))};
const get = (target) => fetch('http://' + target + '/', { mode: 'no-cors' }).then(() => 'open', () => 'refused');
const socket = (target) => new Promise((resolve) => {
  const opened = new WebSocket('ws://' + target + '/');
  opened.onopen = () => resolve('open');
  opened.onerror = () => resolve('refused');
});
const transport = () => new WebTransport('https://127.0.0.1:${insidePort}/').ready.then(() => 'open', () => 'refused');
const call = () => new Promise((resolve) => {
  const relay = 'turn:127.0.0.1:${insidePort}?transport=';
  const connection = new RTCPeerConnection({ iceServers: [
    { urls: 'stun:127.0.0.1:${insidePort}' },
    { urls: [relay + 'udp', relay + 'tcp'], username: 'a', credential: 'b' },
  ] });
  connection.createDataChannel('out');
  connection.onicegatheringstatechange = () => connection.iceGatheringState === 'complete' && resolve('gathered');
  connection.createOffer().then((offer) => connection.setLocalDescription(offer));
});
Promise.all([...targets.flatMap((target) => [get(target), socket(target)]), transport(), call()]).then((answers) => {
  document.title = [...new Set(answers)].join(' ');
});
</script>`);
  };

  it.each([
    ['this machine', '127.0.0.1'],
    ['this machine in ipv6', '[::1]'],
    ['this machine in ipv4 inside ipv6', '[::ffff:127.0.0.1]'],
    ['the network around it', '192.168.1.1'],
    ['where a cloud keeps what its machines may do', '169.254.169.254'],
    ['a link-local address', '[fe80::1]'],
    ['a name that points inside', 'intranet.example'],
    ['a name that points inside and outside', 'both.example'],
  ])('follows a redirect to a public name, and from there none to %s', async (_, inward) => {
    respond = ({ headers }, response) => {
      const location = headers.host === 'site.example' ? 'http://next.example/' : `http://${inward}:${insidePort}/`;
      response.writeHead(302, { location }).end();
    };
    const open = await guarded({
      ...{ 'site.example': [PUBLIC], 'next.example': [PUBLIC] },
      ...{ 'intranet.example': ['127.0.0.1'], 'both.example': [PUBLIC, '127.0.0.1'] },
    });
    expect((await visit('http://site.example/', open.browserArgs)).error).toContain('ERR_SOCKS_CONNECTION_FAILED');
    expect(open.refusals).toMatchObject([{ port: insidePort, reason: 'private-address' }]);
    expect(dialled).toEqual([PUBLIC, PUBLIC]);
    expect(reached).toEqual(new Set());
  });

  it('reaches nothing inside from a page, whatever way it takes', async () => {
    respond = curious();
    const open = await guarded({ 'site.example': [PUBLIC], 'rebind.example': ['127.0.0.1'], localhost: ['127.0.0.1', '::1'] });
    // webtransport exists on secure pages only.
    const secure = '--unsafely-treat-insecure-origin-as-secure=http://site.example';
    expect(await visit('http://site.example/', [...open.browserArgs, secure])).toEqual({ title: 'refused gathered', error: null });
    expect(reached).toEqual(new Set());
    expect(new Set(reasons(open))).toEqual(new Set(['private-address']));
    expect(new Set(dialled)).toEqual(new Set([PUBLIC]));
  });

  it('would be noticed if it did: with no guard the same page gets in every way', async () => {
    respond = curious();
    const { port } = outside.address() as AddressInfo;
    // nobody answers the datagrams, so its scripts wait on. what counts is that they arrived.
    const everyWay = () => vi.waitFor(() => expect(reached).toEqual(new Set(['tcp', 'quic', 'stun'])), { timeout: 60_000 });
    expect((await visit(`http://127.0.0.1:${port}/`, [], everyWay)).error).toBeNull();
  });
});
