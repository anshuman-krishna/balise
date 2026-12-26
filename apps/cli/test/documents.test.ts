import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRegister } from '@balise/evidence';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { openFileRegister } from '@balise/ledger/file';
import { browserInstalled } from '@balise/runner/testing';
import { tool } from './bench.js';

const CONFIG = `version: 1
service: Démarches en ligne
base_url: https://sevre-et-loire.example
scenarios:
  - id: accueil
    path: /accueil
    label: Accueil
profiles: [mobile-4g]
reference_model: swd@4.0
budgets:
  - scope: /accueil
    bytes: { fail: 900KB }
`;
const DOSSIER = `version: 1
supplier: Atelier Sextant
buyer: Métropole de Sèvre-et-Loire
contract: { reference: 2025-DSI-007 }
declaration: { entity: Métropole de Sèvre-et-Loire, contact: numerique@sevre-et-loire.example }
commitments:
  - { id: accueil-poids, text: "La page d'accueil pèse moins de 900 ko", page: accueil, metric: bytes, at_most: 900KB }
`;
const ACCUEIL = { ...scenarioOf('accueil'), label: 'Accueil' };

let folder: string;
const balise = (...argv: string[]) => tool({ cwd: folder }, argv);
const at = (...names: string[]) => join(folder, ...names);
const registerOf = (place: string) => openFileRegister(join(place, '.balise'));
const register = () => new TestRegister(registerOf(folder));

/** a page measured three times, and the two files a document is made with. */
async function measured(place = folder, bytes = [842_000, 843_000, 842_000]): Promise<void> {
  await mkdir(place, { recursive: true });
  await writeFile(join(place, 'balise.yml'), CONFIG);
  await writeFile(join(place, 'dossier.yml'), DOSSIER);
  const into = new TestRegister(registerOf(place));
  for (const value of bytes) await into.measured(ACCUEIL, around(value));
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-documents-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('init', () => {
  it('writes the two other files to fill in, and never over one that is there', async () => {
    expect(await balise('init', '--dossier')).toMatchObject({ code: 0, out: expect.stringContaining('balise document annexe') });
    expect(await balise('init', '--answers', '--lang', 'fr')).toMatchObject({ code: 0, out: expect.stringContaining('78 critères') });
    expect((await readdir(folder)).sort()).toEqual(['dossier.yml', 'reponses.yml']);
    await writeFile(at('dossier.yml'), 'supplier: Atelier Sextant');
    expect(await balise('init', '--dossier')).toMatchObject({ code: 2, err: expect.stringContaining('already there') });
    expect(await readFile(at('dossier.yml'), 'utf8')).toBe('supplier: Atelier Sextant');
  });

  it('writes both at once, or neither when one is there', async () => {
    const both = () => balise('init', '--dossier', '--answers');
    expect(await both()).toMatchObject({ code: 0, err: '' });
    expect((await readdir(folder)).sort()).toEqual(['dossier.yml', 'reponses.yml']);
    await rm(at('dossier.yml'));
    expect(await both()).toMatchObject({ code: 2, err: expect.stringContaining('reponses.yml is already there') });
    expect(await readdir(folder)).toEqual(['reponses.yml']);
  });

  it('takes an address for balise.yml only', async () => {
    const { code, err } = await balise('init', '--dossier', '--url', 'https://exemple.fr');
    expect([code, err]).toEqual([2, expect.stringContaining('--url and --service are for balise.yml')]);
    expect(await readdir(folder)).toEqual([]);
  });
});

describe('attest', () => {
  const answer = (id: string, value: string) => async () => {
    const text = await readFile(at('reponses.yml'), 'utf8');
    await writeFile(at('reponses.yml'), text.replace(new RegExp(`^  ${id.replace('.', '\\.')}: .*$`, 'm'), `  ${id}: ${value}`));
  };
  const recorded = async () => {
    const { attestations } = readRegister(await register().entries());
    return attestations.map(({ value }) => `${value.criterionId} ${value.status} ${value.attestedBy}`);
  };

  it('records what is new under the name of whoever gives it, and nothing twice', async () => {
    await measured();
    await balise('init', '--answers');
    await answer('1.1', 'conforme')();
    await answer('1.2', 'non_conforme')();
    const first = await balise('attest', '--by', 'n. perrin');
    expect(first).toMatchObject({ code: 0, out: expect.stringContaining('2 answers recorded, given by n. perrin') });
    expect(first.out).toMatch(/1 answer .*justification.*: 1\.2\./);
    expect(first.out).toContain('76 criteria');
    expect((await balise('attest', '--by', 'c. morel')).out).toContain('nothing in reponses.yml differs');

    await answer('1.2', '{ status: non_conforme, justification: "aucune revue à ce jour" }')();
    await answer('1.1', 'non_evalue')();
    expect((await balise('attest', '--by', 'c. morel')).out).toContain('2 answers recorded, given by c. morel');
    expect(await recorded()).toEqual([
      '1.1 conforme n. perrin',
      '1.2 non_conforme n. perrin',
      '1.1 non_evalue c. morel',
      '1.2 non_conforme c. morel',
    ]);
  });

  it('refuses a file with a mistake in it, by line and criterion, and records none of it', async () => {
    await measured();
    await balise('init', '--answers');
    await answer('1.1', 'conforme')();
    await answer('1.2', 'oui')();
    const { code, err } = await balise('attest', '--by', 'n. perrin', '--lang', 'fr');
    expect(code).toBe(2);
    expect(err).toMatch(/^reponses\.yml ne peut pas servir tel quel :\n {2}ligne \d+ : critère 1\.2, `status` n’accepte pas `oui`/);
    expect(await recorded()).toEqual([]);
  });

  it('puts no answer on record without a name', async () => {
    expect(await balise('attest')).toMatchObject({ code: 2, err: expect.stringContaining('--by') });
  });
});

describe('document', () => {
  it('writes a page that checks out, records that it did, and numbers the next one', async () => {
    await measured();
    const { code, out } = await balise('document', 'annexe', '--html');
    expect(code).toBe(0);
    const head = (await register().entries())[2]!;
    expect(out).toContain(`register, entry 2  ${head.entryHash}`);
    expect((await balise('document', 'annexe', '--html')).out).toContain('annexe-2026-09-01-2.html');
    expect((await readdir(at('documents'))).sort()).toEqual(['annexe-2026-09-01-2.html', 'annexe-2026-09-01.html']);
    const { documents } = readRegister(await register().entries());
    expect(documents.map(({ value }) => value.files[0]!.name)).toEqual(['annexe-2026-09-01.html', 'annexe-2026-09-01-2.html']);
    expect(await balise('verify')).toMatchObject({ code: 0 });
  });

  it('is in french, or in the language it is asked in', async () => {
    await measured();
    await balise('document', 'declaration', '--html');
    await balise('document', 'rapport', '--html', '--from', '2026-08-01', '--to', '2026-08-31', '--in', 'en', '--out', 'remis');
    expect(await readFile(at('documents', 'declaration-2026-09-01.html'), 'utf8')).toContain('<html lang="fr">');
    expect(await readFile(at('remis', 'rapport-2026-08-31.html'), 'utf8')).toContain('<html lang="en">');
  });

  it.each([
    [['document', 'devis'], 'annexe, rapport, declaration'],
    [['document', 'rapport'], '--from 2026-08-01'],
    [['document', 'annexe', '--from', '2026-08-01'], 'no period'],
    [['document', 'rapport', '--from', '2026-08-31', '--to', '2026-08-01'], 'before it begins'],
    [['document', 'rapport', '--from', '2026-08-01', '--to', '2026-02-30'], '2026-02-30'],
    [['document', 'rapport', '--from', '2026-08-01', '--to', '2026-09-02'], 'still to come'],
  ])('refuses %j', async (argv, reason) => {
    await measured();
    expect(await balise(...argv, '--html')).toMatchObject({ code: 2, err: expect.stringContaining(reason) });
    expect(await readdir(folder)).not.toContain('documents');
  });

  it('says which file is missing or wrong, and where', async () => {
    await measured();
    await rm(at('dossier.yml'));
    expect((await balise('document', 'annexe', '--html')).err).toContain('no dossier.yml');
    await writeFile(at('dossier.yml'), DOSSIER.replace('900KB', '900').replace('contract', '#contract'));
    expect((await balise('document', 'annexe', '--html')).err).toContain('line 7: `commitments.at_most` does not take `900`');
    await writeFile(at('dossier.yml'), DOSSIER.replace('contract', '#contract'));
    const report = await balise('document', 'rapport', '--html', '--from', '2026-08-01', '--to', '2026-08-31');
    expect(report.err).toContain('an execution report needs `contract`');
  });

  it('makes nothing from a register someone touched', async () => {
    await measured();
    const file = at('.balise', 'register.ndjson');
    await writeFile(file, (await readFile(file, 'utf8')).replace('"value":842000', '"value":642000'));
    const { code, err } = await balise('document', 'annexe', '--html');
    expect(code).toBe(1);
    expect(err).toContain('entry 0  its content was changed after it was recorded');
    expect(await readdir(folder)).not.toContain('documents');
  });
});

describe('verify, on a document', () => {
  const FILE = 'documents/annexe-2026-09-01.html';
  const alter = async (change: (html: string) => string) => {
    const html = await readFile(at(FILE), 'utf8');
    expect(change(html)).not.toBe(html);
    await writeFile(at('altered.html'), change(html));
    return balise('verify', 'altered.html');
  };

  it('holds one nobody touched, away from the register it came from', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    await rm(at('.balise'), { recursive: true });
    const { code, out } = await balise('verify', FILE);
    expect(out).toContain('this document says what its evidence gives.');
    expect(out).toContain('Environmental annex to the offer, Démarches en ligne, by Atelier Sextant');
    expect(out).toContain('--after');
    expect(code).toBe(0);
  });

  it('names the figure that was changed on the page, and what it was', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    const { code, out } = await alter((html) => html.replace(/843(?=\s?ko)/u, '743'));
    expect(code).toBe(1);
    expect(out).toMatch(/it says +743 ?ko/);
    expect(out).toMatch(/evidence +843\s?ko/u);
    expect(out).toContain('this document does not hold.');
  });

  it('names the entry when the evidence was changed along with the page', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    const { code, out } = await alter((html) => html.replaceAll('"value":842000', '"value":742000'));
    expect(code).toBe(1);
    expect(out).toContain('its content was changed after it was recorded');
  });

  it('finds a register that was made again from the start by the hash someone noted, or by an earlier document', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    const noted = (await register().entries())[2]!.entryHash;
    const other = at('refait');
    await measured(other, [742_000, 743_000, 742_000, 742_000]);
    await tool({ cwd: other }, ['document', 'annexe', '--html']);
    const again = join('refait', FILE);

    expect(await balise('verify', again)).toMatchObject({ code: 0 });
    expect(await balise('verify', again, '--expect', noted)).toMatchObject({ code: 1, out: expect.stringContaining('no entry has the hash') });
    expect(await balise('verify', again, '--after', FILE)).toMatchObject({ code: 1, out: expect.stringContaining('entry 0 is not the same') });

    await register().measured(ACCUEIL, around(842_000));
    await balise('document', 'annexe', '--html');
    const next = 'documents/annexe-2026-09-01-2.html';
    const honest = await balise('verify', next, '--after', FILE, '--expect', noted.slice(0, 16));
    expect(honest.out).toContain('goes on from the one in documents/annexe-2026-09-01.html, with 2 entries more');
    expect(honest.out).toContain('is entry 2, and the register goes on from it with 2 entries more');
    expect(honest.code).toBe(0);
    expect(await balise('verify', FILE, '--after', next)).toMatchObject({ code: 1, out: expect.stringContaining('2 entries shorter') });
    expect(await balise('verify', next, '--expect', '62a7')).toMatchObject({ code: 2, err: expect.stringContaining('sixteen') });
  });

  it('leaves the pages of another version undecided, and checks its evidence all the same', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    const { code, out } = await alter((html) => html.replace(/"template":\d+/, '"template":99'));
    expect(out).toContain('(template 99)');
    expect(out).toMatch(/captures +\d+ match their hash/);
    expect(code).toBe(2);
  });

  it('writes the page the evidence gives next to an altered one', async () => {
    await measured();
    await balise('document', 'annexe', '--html');
    await alter((html) => html.replace(/843(?=\s?ko)/u, '743'));
    expect(await balise('verify', 'altered.html', '--rebuild', 'again.html')).toMatchObject({ code: 1 });
    expect(await readFile(at('again.html'), 'utf8')).toBe(await readFile(at(FILE), 'utf8'));
    expect(await balise('verify', FILE, '--rebuild', 'again.html')).toMatchObject({ code: 2 });
  });

  it('says so of a file that is none', async () => {
    await writeFile(at('page.html'), '<!doctype html><title>x</title>');
    await writeFile(at('page.pdf'), '%PDF-1.7 not really');
    expect(await balise('verify', 'page.html')).toMatchObject({ code: 2, err: expect.stringContaining('not a document of balise') });
    expect(await balise('verify', 'page.pdf')).toMatchObject({ code: 2, err: expect.stringContaining('not a document of balise') });
    expect(await balise('verify', 'nowhere.pdf')).toMatchObject({ code: 2, err: expect.stringContaining('cannot be opened') });
    expect(await balise('verify', '--expect', 'a'.repeat(64))).toMatchObject({ code: 2, err: expect.stringContaining('--expect') });
  });

  it('lets nothing a document says steer the terminal it is read in', async () => {
    await measured();
    await writeFile(at('dossier.yml'), DOSSIER.replace('Atelier Sextant', '"Atelier\\e[2J\\u202e Sextant"'));
    await balise('document', 'annexe', '--html');
    const { out } = await balise('verify', FILE);
    expect(out).toContain('Atelier\ufffd[2J\ufffd Sextant');
    for (const steering of ['\u001b', '\u202e']) expect(out).not.toContain(steering);
  });
});

describe.skipIf(!(await browserInstalled()))('the pdf', () => {
  it('is written with the page, checks out to the byte, and shows any byte that was changed', async () => {
    await measured();
    expect(await balise('document', 'annexe')).toMatchObject({ code: 0 });
    expect((await readdir(at('documents'))).sort()).toEqual(['annexe-2026-09-01.html', 'annexe-2026-09-01.pdf']);
    const file = 'documents/annexe-2026-09-01.pdf';
    const { code, out } = await balise('verify', file);
    expect(out).toContain('printed again here, and equal to the byte');
    expect(code).toBe(0);

    const data = await readFile(at(file));
    data[Math.floor(data.length / 20)]! ^= 1;
    await writeFile(at('altered.pdf'), data);
    expect([1, 2]).toContain((await balise('verify', 'altered.pdf')).code);
  });
});
