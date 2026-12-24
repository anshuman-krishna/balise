import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserMissing, launchBrowser } from '@balise/runner';
import { startFixtureSite, type FixtureSite } from '@balise/runner/testing';
import { run } from '../src/run.js';

const installed = await launchBrowser().then(
  (browser) => browser.close().then(() => true),
  (error: unknown) => {
    if (!(error instanceof BrowserMissing) || process.env.BALISE_REQUIRE_BROWSER === '1') throw error;
    return false;
  },
);

describe.skipIf(!installed)('balise measure, on a real page', { timeout: 120_000 }, () => {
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
    expect(measured.out).toContain('encore 19 séances');
    expect(measured.out).toContain('hors du conteneur épinglé');
    expect(measured.out).toContain('/app.js');

    const register = await readFile(join(folder, '.balise', 'register.ndjson'), 'utf8');
    expect(register).not.toContain('s3cr3t');
    expect(JSON.parse(register)).toMatchObject({
      sequence: 0,
      payload: { source: { commit: 'c0ffee', branch: 'feature' }, scenario: { route: '/' } },
    });
    expect((await balise('verify')).code).toBe(0);
  });

  it('measures every page of balise.yml, once per profile and pass', async () => {
    await writeFile(
      join(folder, 'balise.yml'),
      `version: 1
service: fixture
base_url: ${site.origin}
scenarios:
  - id: accueil
    path: /
  - id: cache
    path: /cached
runs: 3
profiles: [desktop-fibre]
passes: [cold, warm]
reference_model: swd@4.0
budgets:
  - scope: service
    requests: 10
`,
    );
    const { code, out } = await balise('measure');
    expect(code).toBe(0);
    expect(out.match(/enregistré sous/g)).toHaveLength(4);
    expect(out).toContain('/cached · desktop-fibre · cache plein');
  });

  it('says plainly when nothing answered, records it, and gives no figure', async () => {
    const { code, out } = await balise('measure', 'http://127.0.0.1:9/', '--runs', '3');
    expect(code).toBe(1);
    expect(out).toContain('relevé 3 échoué');
    expect(out).toContain('aucun chiffre');
    expect((await balise('runs')).out).toContain('aucun chiffre');
  });

  it('refuses a page balise.yml does not name', async () => {
    expect(await balise('measure', 'acceuil')).toMatchObject({ code: 2, err: expect.stringContaining('accueil, cache') });
    expect(await balise('measure', 'file:///etc/passwd')).toMatchObject({ code: 2 });
  });
});
