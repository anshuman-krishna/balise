import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openFileRegister } from '@balise/ledger/file';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { run } from '../src/run.js';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-cli-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

export async function balise(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const [out, err]: [string[], string[]] = [[], []];
  const code = await run(argv, {
    cwd: folder,
    env: {},
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    progress: () => {},
    now: () => new Date('2026-09-01T08:00:00.000Z'),
    systemLocale: 'en-GB',
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const CONFIG = `version: 1
service: sevre-et-loire
base_url: https://sevre-et-loire.example
scenarios:
  - id: acte-naissance
    path: /acte-naissance
profiles: [mobile-4g]
reference_model: swd@4.0
budgets:
  - scope: /acte-naissance
    bytes: { warn: 880KB, fail: 900KB }
  - scope: service
    relative_to_baseline: { fail: +5% }
`;

const ACTE = scenarioOf('acte-naissance');

const registerIn = (place: string) => openFileRegister(join(place, '.balise'));

/** twenty calm sessions, which is what a floor takes. written once, because every one of them is synced to the disk. */
let calm: string;
beforeAll(async () => {
  calm = await mkdtemp(join(tmpdir(), 'balise-cli-calm-'));
  await writeFile(join(calm, 'balise.yml'), CONFIG);
  const register = new TestRegister(registerIn(calm));
  for (let index = 0; index < 20; index += 1) await register.measured(ACTE, around(842_000));
});
afterAll(() => rm(calm, { recursive: true, force: true }));

/** a copy of them, to go on from a day later. */
async function history(): Promise<TestRegister> {
  await cp(calm, folder, { recursive: true });
  return new TestRegister(registerIn(folder), '2026-08-02T06:00:00.000Z');
}

describe('balise', () => {
  it('explains itself in both languages and refuses what it does not know', async () => {
    expect(await balise('--help')).toMatchObject({ code: 0, out: expect.stringContaining('measure the pages') });
    expect((await balise('--help', '--lang', 'fr')).out).toContain('mesure les pages');
    expect(await balise()).toMatchObject({ code: 2 });
    expect(await balise('mesure')).toMatchObject({ code: 2, err: expect.stringContaining('mesure is not a command') });
    expect(await balise('check', '--agianst', 'main')).toMatchObject({
      code: 2,
      err: expect.stringMatching(/^balise check does not understand --agianst\.\n\nbalise check \[--against main\]/),
    });
    expect((await balise('check', '--against', '--lang', 'fr')).err).toContain('ne comprend pas --against');
    expect(await balise('--lang', 'de')).toMatchObject({ code: 2 });
  });
});

describe('init', () => {
  it('writes a file the tool can read, once', async () => {
    expect((await balise('init', '--url', 'https://exemple.fr/demarches/acte')).code).toBe(0);
    const text = await readFile(join(folder, 'balise.yml'), 'utf8');
    expect(text).toContain('path: /demarches/acte');
    // it parses: the next thing missing is a measurement, not a valid file.
    expect((await balise('check')).err).toContain('nothing has been measured yet');
    expect(await balise('init')).toMatchObject({ code: 2, err: expect.stringContaining('already there') });
    expect(await readFile(join(folder, 'balise.yml'), 'utf8')).toBe(text);
  });

  it('refuses an address it could not measure', async () => {
    expect(await balise('init', '--url', 'ftp://exemple.fr')).toMatchObject({ code: 2 });
  });
});

describe('a broken balise.yml', () => {
  it('is refused with the lines that broke it', async () => {
    await writeFile(join(folder, 'balise.yml'), CONFIG.replace('bytes:', 'bites:'));
    const { code, err } = await balise('runs');
    expect(code).toBe(2);
    expect(err).toMatch(/line 11: `budgets` does not know `bites`/);
  });
});

describe('check', () => {
  it('passes what is inside the limits', async () => {
    const register = await history();
    await register.measured(ACTE, around(842_000));
    const { code, out } = await balise('check');
    expect(out).toContain('843 KB');
    expect(out).toContain('57 KB left');
    expect(code).toBe(0);
  });

  it('fails on a breach', async () => {
    const register = await history();
    await register.measured(ACTE, around(930_000));
    const { code, out } = await balise('check');
    expect(code).toBe(1);
    expect(out).toContain('31 KB past it');
    expect(out).toContain('1 budget over its limit');
  });

  it('holds growth against the last session of the branch it is given', async () => {
    const register = await history();
    await register.measured(ACTE, around(842_000), { branch: 'main' });
    await register.measured(ACTE, around(500_000), { branch: 'essai' });
    await register.measured(ACTE, around(894_000), { branch: 'video' });
    const against = await balise('check', '--against', 'main');
    expect(against.out).toMatch(/breach +bytes, Δ vs baseline +6.2 % +limit \+5%/);
    expect(against.code).toBe(1);
    expect((await balise('check', '--against', 'develop')).out).toContain('no earlier session on develop');
  });

  it('cannot fail a page that has no floor yet', async () => {
    await writeFile(join(folder, 'balise.yml'), CONFIG);
    await new TestRegister(registerIn(folder)).measured(ACTE, around(5_000_000));
    const { code, out } = await balise('check');
    expect(code).toBe(0);
    expect(out).toContain('noise floor not established');
  });

  it('does not pass when no limit covered anything', async () => {
    const register = await history();
    await register.measured(ACTE, around(842_000));
    await writeFile(
      join(folder, 'balise.yml'),
      CONFIG.replace('scope: /acte-naissance', 'scope: /acte-naisance').replace(/ {2}- scope: service[^]*$/, ''),
    );
    const { code, out } = await balise('check');
    expect(code).toBe(1);
    expect(out).toContain('`/acte-naisance` (line 11) matches no measured page');
  });

  it('holds each profile of a page to its own figures', async () => {
    const register = await history();
    await register.measured(ACTE, around(842_000));
    await register.measured(scenarioOf('acte-naissance', { profile: 'desktop-fibre' }), around(1_200_000));
    await writeFile(join(folder, 'balise.yml'), CONFIG.replace('profiles: [mobile-4g]', 'profiles: [mobile-4g, desktop-fibre]'));
    const { out } = await balise('check');
    const [mobile, desktop] = out.split('desktop-fibre');
    expect(mobile).toContain('843 KB');
    expect(mobile).not.toContain('noise floor not established');
    expect(desktop).toContain('noise floor not established');
    expect(desktop).not.toContain('843 KB');
  });

  it('decides nothing on script time, however far past its limit', async () => {
    await (await history()).measured(ACTE, around(842_000));
    await writeFile(join(folder, 'balise.yml'), CONFIG.replace('bytes: { warn: 880KB, fail: 900KB }', 'js_time_ms: { fail: 90 }'));
    const { code, out } = await balise('check');
    expect(code).toBe(0);
    expect(out).toMatch(/not evaluated +JS time +- +limit 90, this metric does not reproduce yet/);
  });

  it('stops blocking once an override is recorded, and keeps counting the breach', async () => {
    const register = await history();
    await register.measured(ACTE, around(930_000));
    const recorded = await balise(
      ...['override', '--scope', '/acte-naissance', '--metric', 'bytes', '--until', '2026-09-15'],
      ...['--reason', 'campaign video', '--by', 'c.morel'],
    );
    expect(recorded.code).toBe(0);
    const { code, out } = await balise('check');
    expect(code).toBe(0);
    expect(out).toContain('allowed by c.morel: campaign video');
    expect(out).toContain('1 budget over its limit');
  });

  it('refuses an override that no limit would hear', async () => {
    const register = await history();
    const attempt = (scope: string, metric: string) =>
      balise('override', '--scope', scope, '--metric', metric, '--by', 'c.morel', '--reason', 'campaign video');
    expect(await attempt('/acte-naisance', 'bytes')).toMatchObject({
      code: 2,
      err: expect.stringContaining('no limit on bytes for /acte-naisance. it has one for: /acte-naissance'),
    });
    expect(await attempt('/acte-naissance', 'dom_nodes')).toMatchObject({
      code: 2,
      err: expect.stringContaining('no limit on dom_nodes'),
    });
    expect(await register.entries()).toHaveLength(20);
  });

  it('refuses an override with no reason', async () => {
    await history();
    expect(
      await balise('override', '--scope', 'service', '--metric', 'bytes', '--by', 'c.morel', '--reason', ' '),
    ).toMatchObject({ code: 2, err: expect.stringContaining('--reason') });
  });
});

describe('runs', () => {
  it('sets each session against the one before, through the floor', async () => {
    const register = await history();
    await register.measured(ACTE, around(842_500));
    await register.measured(ACTE, around(930_000));
    const { code, out } = await balise('runs', '--lang', 'fr');
    expect(code).toBe(0);
    const lines = out.trimEnd().split('\n').slice(-2);
    expect(lines[0]).toMatch(/844 ko .*\+500 o +aucun changement significatif/);
    expect(lines[1]).toMatch(/931 ko .*\+88 ko +régression/);
  });
});

describe('verify', () => {
  it('passes a register nobody touched and says what that does not prove', async () => {
    await history();
    const { code, out } = await balise('verify');
    expect(code).toBe(0);
    expect(out).toMatch(/every link holds, last hash [0-9a-f]{64}/);
    expect(out).toContain('can rewrite all of it');
  });

  it('counts one entry as one, in both languages', async () => {
    await writeFile(join(folder, 'balise.yml'), CONFIG);
    await new TestRegister(registerIn(folder)).measured(ACTE, around(842_000));
    expect((await balise('verify')).out).toContain('register of org_sextant, 1 entry\n');
    expect((await balise('verify', '--lang', 'fr')).out).toContain('registre de org_sextant, 1 entrée\n');
  });

  it('names the entry, the run and the figure someone changed', async () => {
    await history();
    const file = join(folder, '.balise', 'register.ndjson');
    const lines = (await readFile(file, 'utf8')).split('\n');
    lines[4] = lines[4]!.replace('"value":841000', '"value":612000');
    await writeFile(file, lines.join('\n'));
    const { code, out } = await balise('verify');
    expect(code).toBe(1);
    expect(out).toMatch(/chain +1 problem\n/);
    expect(out).toContain('entry 4  its content was changed after it was recorded');
    expect(out).toContain('run 3, bytes: 612 KB recorded, the capture gives 841 KB');
  });
});
