import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packagedFonts } from '@balise/documents/fonts';
import { readRegister } from '@balise/evidence';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { openFileRegister } from '@balise/ledger/file';
import type { OrganizationId } from '@balise/schemas';
import { openData, startServer, type RunningServer } from '@balise/server';
import type { Io } from '../src/io.js';
import { tool } from './bench.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CONFIG = `version: 1
service: Démarches en ligne
base_url: https://sevre-et-loire.example
scenarios:
  - { id: accueil, path: /accueil, label: Accueil }
profiles: [mobile-4g]
reference_model: swd@4.0
budgets:
  - scope: /accueil
    bytes: { fail: 900KB }
`;
const ACCUEIL = { ...scenarioOf('accueil'), label: 'Accueil' };
const METROPOLE = 'metropole' as OrganizationId;

let root: string;
/** the folder of a laptop, and what the server keeps for the organisation. */
let folder: string;
let kept: string;
const registerOf = (place: string, organization = METROPOLE) =>
  new TestRegister(openFileRegister(join(place, '.balise')), undefined, organization);
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'balise-remote-'));
  folder = join(root, 'laptop');
  kept = join(root, 'data', 'registers', METROPOLE);
  await mkdir(folder);
  await writeFile(join(folder, 'balise.yml'), CONFIG);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('a folder and the server that keeps its register', () => {
  let server: RunningServer;
  let env: Record<string, string>;
  const tokenFor = async (organization: string, ...scopes: string[]) => {
    const { out } = await tool({ cwd: root }, [
      ...['token', 'create', '--data', 'data', '--org', organization, '--name', 'essai'],
      ...(scopes.length === 0 ? [] : ['--scope', scopes.join(',')]),
    ]);
    return out.split('\n')[0]!;
  };
  beforeEach(async () => {
    const token = await tokenFor(METROPOLE);
    server = await startServer(
      {
        ...(await openData(join(root, 'data'), () => new Date('2026-09-01T08:00:00.000Z'))),
        ...{ fonts: await packagedFonts(), tool: 'balise test' },
      },
      { host: '127.0.0.1', port: 0 },
    );
    env = { BALISE_SERVER: `http://127.0.0.1:${server.port}`, BALISE_TOKEN: token };
  });
  afterEach(() => server.close());

  const remote = (...argv: string[]) => tool({ cwd: folder, env }, argv);
  const names = async (place: string) => {
    const { overrides } = readRegister(await registerOf(place).entries());
    return overrides.map(({ value }) => value.by);
  };
  const letPass = (by: string) => ['override', '--scope', '/accueil', '--metric', 'bytes', '--reason', 'travaux', '--by', by];

  it('sends what was recorded without it, once, and the files beside it', async () => {
    const register = registerOf(folder);
    for (const bytes of [842_000, 842_100, 842_200]) await register.measured(ACCUEIL, around(bytes));
    const first = await remote('push');
    expect(first.err).toBe('');
    expect(first.out).toContain('3 entries sent to');
    expect(first.out).toContain('balise.yml');
    expect(await registerOf(kept).entries()).toEqual(await register.entries());
    expect(await readFile(join(kept, 'balise.yml'), 'utf8')).toBe(CONFIG);
    expect((await remote('push')).out).toContain('had every entry already');
    expect(await remote('verify')).toMatchObject({ code: 0, out: expect.stringContaining('3 entries') });
  });

  it('takes the register of a service whose name is a sentence', async () => {
    const service = 'Démarches en ligne de la métropole de Sèvre-et-Loire et de ses communes membres';
    await writeFile(join(folder, 'balise.yml'), CONFIG.replace('Démarches en ligne', service));
    await tool({ cwd: folder }, letPass('c. morel'));
    const owner = (await openFileRegister(join(folder, '.balise')).owner())!;
    env = { ...env, BALISE_TOKEN: await tokenFor(owner) };
    expect(await remote('push')).toMatchObject({ code: 0, err: '' });
    expect(await openFileRegister(join(root, 'data', 'registers', owner, '.balise')).owner()).toBe(owner);
  });

  it('takes a token that may only add for that, and for nothing that reads', async () => {
    await registerOf(folder).measured(ACCUEIL, around(842_000));
    env = { ...env, BALISE_TOKEN: await tokenFor(METROPOLE, 'ingest') };
    expect((await remote('push')).code).toBe(0);
    expect(await remote('runs')).toMatchObject({ code: 2, err: expect.stringContaining('scope read') });
  });

  it('writes one register from two machines, each going on from where the other ended', async () => {
    const other = join(root, 'ci');
    await mkdir(other);
    await writeFile(join(other, 'balise.yml'), CONFIG);
    await registerOf(folder).measured(ACCUEIL, around(842_000));
    await remote('push');
    for (const [place, by] of [[other, 'ci'], [folder, 'c. morel'], [other, 'ci again']] as const) {
      expect(await tool({ cwd: place, env }, letPass(by))).toMatchObject({ code: 0, err: '' });
    }
    expect(await names(kept)).toEqual(['ci', 'c. morel', 'ci again']);
    expect(await names(other)).toEqual(['ci', 'c. morel', 'ci again']);
    expect(await tool({ cwd: other, env }, ['verify'])).toMatchObject({ code: 0 });
  });

  it('records nothing on its own while the folder has entries the server does not know', async () => {
    const register = registerOf(folder);
    await register.measured(ACCUEIL, around(842_000));
    await remote('push');
    await register.measured(ACCUEIL, around(842_100));
    expect(await remote(...letPass('c. morel'))).toMatchObject({ code: 2, err: expect.stringContaining('balise push') });
    expect(await names(folder)).toEqual([]);
  });

  it('changes neither register when the two are not the same one', async () => {
    await registerOf(folder).measured(ACCUEIL, around(842_000));
    await remote('push');
    const other = join(root, 'other');
    await mkdir(other);
    await writeFile(join(other, 'balise.yml'), CONFIG);
    for (const bytes of [742_000, 742_100]) await registerOf(other).measured(ACCUEIL, around(bytes));
    const before = await registerOf(kept).entries();
    for (const argv of [['push'], letPass('x')]) {
      expect(await tool({ cwd: other, env }, argv)).toMatchObject({ code: 2, err: expect.stringContaining('neither was changed') });
    }
    expect(await registerOf(kept).entries()).toEqual(before);
    expect(await registerOf(other).entries()).toHaveLength(2);
  });

  it('refuses a folder of another organisation', async () => {
    await registerOf(folder, 'autre' as OrganizationId).measured(ACCUEIL, around(842_000));
    expect(await remote('push')).toMatchObject({ code: 2, err: expect.stringContaining('the token is for metropole') });
  });

  it('lets a token go no further than its server, and no way but https', async () => {
    const asked = (address: string) => tool({ cwd: folder, env: { BALISE_SERVER: address, BALISE_TOKEN: env.BALISE_TOKEN! } }, ['push']);
    expect(await asked('http://balise.example')).toMatchObject({ code: 2, err: expect.stringContaining('over https') });
    expect(await tool({ cwd: folder, env: { BALISE_TOKEN: 'x' } }, ['runs'])).toMatchObject({ code: 2, err: expect.stringContaining('go together') });
    expect(await tool({ cwd: folder }, ['push'])).toMatchObject({ code: 2, err: expect.stringContaining('BALISE_SERVER') });
  });

  it('says why when nobody answers, and when it is not the server that does', async () => {
    const other = createServer();
    other.listen(0, '127.0.0.1');
    await once(other, 'listening');
    const { port } = other.address() as AddressInfo;
    const asked = (...argv: string[]) => tool({ cwd: folder, env: { ...env, BALISE_SERVER: `http://127.0.0.1:${port}` } }, argv);
    // the page a network shows until somebody signs in, which answers everything with 200.
    other.on('request', (_, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Bienvenue</title>'));
    for (const argv of [['push'], ['runs'], letPass('c. morel')]) {
      expect(await asked(...argv)).toMatchObject({ code: 2, err: expect.stringContaining('it is not balise that answers') });
    }
    // a server that sends the token elsewhere does not get it there.
    const seen: string[] = [];
    const elsewhere: Server = createServer((request, response) => {
      seen.push(request.headers.authorization ?? 'nothing');
      response.end('{}');
    });
    elsewhere.listen(0, '127.0.0.1');
    await once(elsewhere, 'listening');
    other.removeAllListeners('request');
    other.on('request', (_, response) => response.writeHead(307, { location: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/` }).end());
    expect(await asked('runs')).toMatchObject({ code: 2, err: expect.stringContaining('does not answer') });
    expect(seen).toEqual([]);
    for (const one of [other, elsewhere]) {
      one.closeAllConnections();
      one.close();
    }
    await once(other, 'close');
    expect(await asked('push')).toMatchObject({ code: 2, err: expect.stringContaining('does not answer (ECONNREFUSED)') });
  });

  it('says how far it came when somebody else adds in the middle of it', async () => {
    const register = registerOf(folder);
    // more than one push takes: fifty entries at a time.
    for (let index = 0; index < 51; index += 1) await register.measured(ACCUEIL, around(842_000 + index));
    const passed = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const headers = { authorization: request.headers.authorization!, 'content-type': 'application/json' };
      const answer = await fetch(`http://127.0.0.1:${server.port}${request.url}`, {
        ...{ method: request.method!, headers },
        ...(request.method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
      });
      const text = await answer.text();
      if (request.method === 'POST' && answer.ok) {
        const mine = openFileRegister(join(kept, '.balise'));
        await new TestRegister(mine, '2026-08-20T06:00:00.000Z', METROPOLE).measured(ACCUEIL, around(611_000));
      }
      response.writeHead(answer.status, { 'content-type': 'application/json' }).end(text);
    });
    passed.listen(0, '127.0.0.1');
    await once(passed, 'listening');
    const through = { ...env, BALISE_SERVER: `http://127.0.0.1:${(passed.address() as AddressInfo).port}` };
    expect(await tool({ cwd: folder, env: through }, ['push'])).toMatchObject({ code: 2, err: expect.stringContaining('50 entries of this folder are in') });
    passed.closeAllConnections();
    passed.close();
  });

  it('is turned away with a token that was taken back', async () => {
    const id = /^balise_([0-9a-f]{12})_/.exec(env.BALISE_TOKEN!)![1]!;
    expect((await tool({ cwd: root }, ['token', 'list', '--data', 'data'])).out).toMatch(new RegExp(`^ +${id} +metropole +ingest,read +essai +until `));
    expect(await tool({ cwd: root }, ['token', 'revoke', id, '--data', 'data'])).toMatchObject({ code: 0 });
    expect((await tool({ cwd: root }, ['token', 'list', '--data', 'data'])).out).toContain('withdrawn');
    expect(await remote('runs')).toMatchObject({ code: 2, err: expect.stringContaining('does not know this token') });
  });
});

describe('balise token', () => {
  it.each([
    [['token', 'create', '--data', 'data', '--org', '../ailleurs', '--name', 'x'], 'names a folder'],
    [['token', 'create', '--data', 'data', '--org', 'metropole'], '--name'],
    [['token', 'create', '--data', 'data', '--org', 'metropole', '--name', 'x', '--scope', 'all'], 'ingest, read'],
    [['token', 'revoke', '--data', 'data'], 'create, list or revoke'],
    [['token', 'revoke', 'a'.repeat(12), '--data', 'data'], 'no token'],
    [['token', 'list'], '--data'],
  ])('refuses %j', async (argv, reason) => {
    expect(await tool({ cwd: root }, argv)).toMatchObject({ code: 2, err: expect.stringContaining(reason) });
  });
});

describe('balise serve', () => {
  /** starts it, and stops it once the visit is over. */
  async function served(argv: string[], visit: (address: string) => Promise<void>, given: Partial<Io> = {}) {
    const app = join(root, 'app');
    await mkdir(app, { recursive: true });
    await writeFile(join(app, 'index.html'), '<!doctype html><title>balise</title>');
    let stop = () => {};
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    let ready = (_: string) => {};
    const address = new Promise<string>((resolve) => (ready = resolve));
    const said: string[] = [];
    const out = (text: string) => {
      said.push(text);
      ready(/http:\S+/.exec(text)?.[0] ?? '');
    };
    const running = tool({ cwd: folder, app, stopped: () => stopped, out, ...given }, ['serve', '--port', String(3280 + argv.length), ...argv]);
    const at = await Promise.race([address, running.then(({ err }) => Promise.reject(new Error(err)))]);
    await visit(at).finally(stop);
    return { ...(await running), out: said.join('\n') };
  }

  it('shows a folder to whoever has the address it prints, and to nobody else', async () => {
    const register = registerOf(folder);
    await register.measured(ACCUEIL, around(842_000));
    const { code, err } = await served([], async (address) => {
      const { origin, hash } = new URL(address);
      const token = hash.replace('#token=', '');
      expect((await fetch(`${origin}/api/register`)).status).toBe(401);
      const heard = await fetch(`${origin}/api/register`, { headers: { authorization: `Bearer ${token}` } });
      expect(((await heard.json()) as { entries: unknown[] }).entries).toHaveLength(1);
      expect(await (await fetch(origin)).text()).toContain('<title>balise</title>');
    });
    expect([code, err]).toEqual([0, '']);
  });

  it.each([
    [['--host', '0.0.0.0'], 'needs --data and --public-url'],
    [['--host', '0.0.0.0', '--data', 'data'], 'needs --data and --public-url'],
    [['--data', 'data', '--public-url', 'http://balise.example'], 'https address'],
    [['--data', 'data', '--public-url', 'https://balise.example', '--proxy', 'nginx'], 'the ip address'],
  ])('does not start with %j', async (argv, reason) => {
    await expect(served(argv, async () => {})).rejects.toThrow(reason);
  });

  it('says that a web server nobody named makes one visitor of them all', async () => {
    const behind = ['--data', 'data', '--public-url', 'https://balise.example'];
    expect((await served(behind, async () => {})).out).toContain('counts as one visitor');
    expect((await served([...behind, '--proxy', '127.0.0.1'], async () => {})).out).not.toContain('one visitor');
  });

  describe('with the free scan', () => {
    const launch = vi.spyOn(chromium, 'launch');
    beforeEach(() => void launch.mockReset());
    afterAll(() => launch.mockRestore());
    const starts = () => launch.mockResolvedValue({ close: async () => {} } as Browser);

    it('opens what visitors type in a process of its own, so many a day', async () => {
      starts();
      const scanner = { module: join(root, 'scanner.mjs') };
      await writeFile(
        scanner.module,
        `process.once('message', ({ url }) => process.send({ kind: 'failed', message: 'asked for ' + url }, () => process.disconnect()));`,
      );
      const { out, err } = await served(['--data', 'data', '--scan', '1'], async (address) => {
        const scans = new URL('/api/scans', address);
        const ask = () =>
          fetch(scans, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"address":"un.example"}' });
        const { id } = (await (await ask()).json()) as { id: string };
        await vi.waitFor(async () => expect(await (await fetch(`${scans.href}/${id}`)).json()).toEqual({ state: 'failed' }), 20_000);
        expect((await ask()).status).toBe(503);
      }, { scanner });
      expect(out).toContain('the free scan is open, 1 a day at most');
      expect(err).toMatch(/^scan [0-9a-f]{8} failed: asked for https:\/\/un\.example\/$/);
      expect(launch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chromiumSandbox: true }));
    });

    it('does not start while the sandbox of the browser is turned off', async () => {
      starts();
      const env = { BALISE_CHROMIUM_SANDBOX: 'off' };
      await expect(served(['--scan', '5'], async () => {}, { env })).rejects.toThrow('one of the two has to go');
      expect(launch).not.toHaveBeenCalled();
    });

    it('does not start where the browser cannot have its sandbox', async () => {
      launch.mockRejectedValue(new Error('browserType.launch: closed\nNo usable sandbox!'));
      await expect(served(['--scan', '5'], async () => {})).rejects.toThrow(/without it no stranger’s address is opened.*launch: closed/);
    });

    it('is not there unless it was asked for', async () => {
      await served([], async (address) => {
        expect(await (await fetch(new URL('/api/session', address))).json()).toMatchObject({ scans: null });
      });
      expect(launch).not.toHaveBeenCalled();
    });
  });

  it('keeps registers without the app, and shows nothing without it', async () => {
    const app = join(root, 'nowhere');
    await registerOf(folder).measured(ACCUEIL, around(842_000));
    await expect(served([], async () => {}, { app })).rejects.toThrow('without the app');
    const { code, out } = await served(['--data', 'data'], async (address) => {
      expect((await fetch(address)).status).toBe(404);
      expect((await fetch(new URL('/api/session', address))).status).toBe(200);
    }, { app });
    expect(code).toBe(0);
    expect(out).toContain('without the app');
  });
});
