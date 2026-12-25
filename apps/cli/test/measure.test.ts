import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserMissing, launchBrowser } from '@balise/runner';
import { startFixtureSite, type FixtureSite } from '@balise/runner/testing';
import { readConfig } from '@balise/budgets';
import { targetsOf } from '../src/commands/measure.js';
import { openSession, type Io } from '../src/io.js';
import { run } from '../src/run.js';

const installed = await launchBrowser().then(
  (browser) => browser.close().then(() => true),
  (error: unknown) => {
    if (!(error instanceof BrowserMissing) || process.env.BALISE_REQUIRE_BROWSER === '1') throw error;
    return false;
  },
);

const configOf = (baseUrl: string, passes: string, profiles: string) => `version: 1
service: fixture
base_url: ${baseUrl}
scenarios:
  - id: accueil
    path: /
  - id: cache
    path: /cached
runs: 3
profiles: ${profiles}
passes: ${passes}
reference_model: swd@4.0
budgets:
  - scope: service
    requests: 10
`;

describe('what balise measure goes through', () => {
  it('is every page of balise.yml, once per profile and pass', () => {
    const read = readConfig(configOf('https://sevre-et-loire.example', '[cold, warm]', '[desktop-fibre, mobile-4g]'), 'fr');
    if (read.status !== 'ok') throw new Error(read.issues[0]!.message);
    const io: Io = { cwd: '.', env: {}, out: () => {}, err: () => {}, progress: () => {}, now: () => new Date(), systemLocale: 'fr' };
    const targets = targetsOf(openSession(io, 'fr'), read.config, { targets: [], sessions: 1, coverage: false });
    expect(targets.map(({ url, scenario }) => `${url} ${scenario.profile} ${scenario.pass}`)).toEqual([
      'https://sevre-et-loire.example/ desktop-fibre cold',
      'https://sevre-et-loire.example/ desktop-fibre warm',
      'https://sevre-et-loire.example/ mobile-4g cold',
      'https://sevre-et-loire.example/ mobile-4g warm',
      'https://sevre-et-loire.example/cached desktop-fibre cold',
      'https://sevre-et-loire.example/cached desktop-fibre warm',
      'https://sevre-et-loire.example/cached mobile-4g cold',
      'https://sevre-et-loire.example/cached mobile-4g warm',
    ]);
  });
});

describe.skipIf(!installed)('balise measure, on a real page', () => {
  let folder: string;
  let site: FixtureSite;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'balise-measure-'));
    site = await startFixtureSite();
  });
  afterAll(async () => {
    await site.close();
    await rm(folder, { recursive: true, force: true });
  });

  async function balise(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
    const [out, err]: [string[], string[]] = [[], []];
    const code = await run(argv, {
      cwd: folder,
      env: { GITHUB_SHA: 'merge', BALISE_COMMIT: 'c0ffee', GITHUB_HEAD_REF: 'feature' },
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      progress: () => {},
      now: () => new Date(),
      systemLocale: 'fr-FR',
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  it('measures an address with nothing set up, records it, and can verify it', async () => {
    const measured = await balise('measure', `${site.origin}/?jeton=s3cr3t`, '--runs', '3', '--profile', 'desktop-fibre');
    expect(measured.err).toBe('');
    expect(measured.code).toBe(0);
    expect(measured.out).toMatch(/requêtes +4 +± 0 +confiance faible/);
    expect(measured.out).toMatch(/temps JS +[\d,]+ ms +± [\d,]+ ms +ne se reproduit pas encore : ni confiance ni verdict/);
    expect(measured.out).toContain('encore 19 séances');
    expect(measured.out).toContain('hors du conteneur épinglé');
    expect(measured.out).toContain('/app.js');
    expect(measured.out).not.toContain('mène à');

    const register = await readFile(join(folder, '.balise', 'register.ndjson'), 'utf8');
    expect(register).not.toContain('s3cr3t');
    expect(JSON.parse(register)).toMatchObject({
      sequence: 0,
      payload: { source: { commit: 'c0ffee', branch: 'feature' }, scenario: { route: '/' } },
    });
    expect((await balise('verify')).code).toBe(0);
  });

  it('measures a page of balise.yml by its id, from an empty cache and from a full one', async () => {
    await writeFile(join(folder, 'balise.yml'), configOf(site.origin, '[cold, warm]', '[desktop-fibre]'));
    const { code, out } = await balise('measure', 'cache');
    expect(code).toBe(0);
    expect(out.match(/enregistré sous/g)).toHaveLength(2);
    expect(out).toContain('/cached · desktop-fibre · cache vide');
    expect(out).toContain('/cached · desktop-fibre · cache plein');
  });

  it('names an answer that was cut short, once for all the runs it happened in', async () => {
    const { code, out } = await balise('measure', `${site.origin}/broken-picture`, '--runs', '3', '--profile', 'desktop-fibre');
    expect(code).toBe(0);
    expect(out).toMatch(/1 réponse a été interrompue, .*ne compte que pour ce qui en est arrivé : \/broken\.png\n/);
  });

  it('measures a page that moved to another origin where it is, and says where', async () => {
    const { code, out } = await balise('measure', `${site.origin}/left`, '--runs', '3', '--profile', 'desktop-fibre');
    expect(code).toBe(0);
    expect(out).toMatch(/l’adresse mène à http:\/\/(127\.0\.0\.1|localhost):\d+, et la page a été mesurée là/);
    expect(out).not.toContain(`mène à ${site.origin},`);
  });

  it('says plainly when nothing answered, records it, and gives no figure', async () => {
    const { code, out } = await balise('measure', 'http://127.0.0.1:9/', '--runs', '3');
    expect(code).toBe(1);
    expect(out).toContain('relevé 3 échoué');
    expect(out).toContain('0 relevé a abouti et il en faut 3');
    expect(out).toContain('aucun chiffre');
    expect((await balise('runs')).out).toContain('aucun chiffre');
  });

  it('names the option when a session is asked for with too few runs', async () => {
    expect(await balise('measure', site.origin, '--runs', '2')).toMatchObject({
      code: 2,
      err: '--runs 2 : un chiffre est une médiane, il lui faut au moins 3 relevés.',
    });
    expect((await balise('measure', site.origin, '--sessions', '0')).err).toContain('--sessions attend un nombre entier');
  });

  it('refuses a page balise.yml does not name', async () => {
    expect(await balise('measure', 'acceuil')).toMatchObject({ code: 2, err: expect.stringContaining('accueil, cache') });
    expect(await balise('measure', 'file:///etc/passwd')).toMatchObject({ code: 2 });
  });
});
