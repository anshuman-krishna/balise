import { beforeAll, describe, expect, it } from 'vitest';
import { sha256 } from '@balise/ledger';
import { rgesn2024v2 } from '@balise/rule-packs';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { blocksOf } from '../src/compare.js';
import { quotedSessions, readContents } from '../src/contents.js';
import { axisEnd } from '../src/drawings.js';
import { TEMPLATE, type DocumentEvidence, type DocumentKind } from '../src/evidence.js';
import { renderDocument } from '../src/render.js';
import { words } from '../src/words.js';
import { answer, CONFIG, DOSSIER, evidenceOf, summer } from './build.js';

/** a limit and a signed commitment on script time, both of them passed. */
const SCRIPTS = {
  config: CONFIG.replace('requests: { fail: 60 }', 'js_time_ms: { fail: 90 }'),
  dossier: DOSSIER.replace(
    'declaration:',
    `  - { id: scripts, text: Moins de 90 ms, page: accueil, metric: js_time_ms, at_most: 90, signed_on: 2026-07-01 }
declaration:`,
  ),
};

/** short names in place of the fonts, so that a page here is about what the package writes. */
const FONTS = { archivo: 'QQ==', publicSans: 'UA==', martianMono: 'TQ==' };

let register: TestRegister;
beforeAll(async () => {
  register = await summer();
});

const draw = async (kind: DocumentKind, more: Parameters<typeof evidenceOf>[2] = {}, from = register) =>
  renderDocument(await evidenceOf(from, kind, more), FONTS);
const bare = (text: string) => text.replaceAll('\u00a0', ' ');
/** everything a reader sees, with ordinary spaces. */
const textOf = (html: string) => bare(blocksOf(html).map((block) => block.text).join('\n'));
/** the rows of every table, each as its cells. */
const rowsOf = (html: string) =>
  [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([row]) => blocksOf(row).map((block) => bare(block.text)));
const rowWith = (html: string, ...wanted: string[]) =>
  rowsOf(html).filter((cells) => wanted.every((text) => cells.some((cell) => cell.includes(text))));

describe('a document', () => {
  it('is the same page, byte for byte, from the same evidence', async () => {
    const evidence = await evidenceOf(register, 'annexe');
    const again = JSON.parse(JSON.stringify(evidence)) as DocumentEvidence;
    expect(renderDocument(again, FONTS)).toBe(renderDocument(evidence, FONTS));
  });

  // when one of these moves, documents already handed out no longer draw the
  // same. raise TEMPLATE, then write the new digests down.
  it('draws what template 2 drew', async () => {
    expect(TEMPLATE).toBe(2);
    const digests: Record<string, string> = {};
    for (const kind of ['annexe', 'rapport', 'declaration'] as const) {
      for (const locale of ['fr', 'en'] as const) {
        digests[`${kind} ${locale}`] = sha256(await draw(kind, { locale })).slice(0, 16);
      }
    }
    expect(digests).toMatchInlineSnapshot(`
      {
        "annexe en": "cd4682cfd4a3031a",
        "annexe fr": "a2b3f1a644d5a4ad",
        "declaration en": "44e41db94435da08",
        "declaration fr": "114ed2c086f87f68",
        "rapport en": "ee53cb76d1a12a42",
        "rapport fr": "0edf218a457a1fb4",
      }
    `);
  });

  it('fetches nothing, runs nothing, and keeps every name in the file as text', async () => {
    const html = await draw('annexe', { dossier: DOSSIER.replace('Atelier Sextant', '<img src=x onerror=alert(1)>') });
    expect(html).toContain(`content="default-src &#x27;none&#x27;;`);
    expect(html).not.toMatch(/<img|<link|<iframe|src="http|url\(http/);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>');
  });

  it.each(['annexe', 'rapport', 'declaration'] as const)('sets the apostrophe of print in all its own words: %s', async (kind) => {
    // what the supplier wrote stays as it was typed, so it is taken out first.
    const dossier = DOSSIER.replaceAll("'", '');
    expect(textOf(await draw(kind, { dossier })).match(/.*\p{L}'\p{L}.*/gu)).toBeNull();
  });

  it('says on its first page that it is an example, and at the foot of the others', async () => {
    const html = await draw('annexe');
    expect(textOf(html)).toContain('Métropole de Sèvre-et-Loire et le service qu’il décrit n’existent pas');
    expect(html).toContain('content: "exemple, preuves ');
    const real = await draw('annexe', { dossier: DOSSIER.replace('example: true', 'example: false') });
    expect(real).toContain('content: "preuves ');
    expect(textOf(real)).not.toContain('exemple');
  });

  it('says what is not settled: the draft, the machine, the missing floor, the open decisions', async () => {
    const text = textOf(await draw('annexe', { locale: 'en' }));
    expect(text).toContain('is a draft (version 1.0-draft) and is not in force');
    expect(text).toContain('2 of the 2 sessions quoted here were made outside the pinned container');
    expect(text).toContain('No noise floor is established yet for: Demander un acte de naissance');
    expect(text).toContain('JS time does not reproduce from one session to the next yet');
    expect(text).toContain('The factor of the noise floor, provisionally 1.2.');
    expect(text).toContain('Whether the floor must also cover the spread between sessions.');
  });
});

describe('the annex', () => {
  it('prints no measured value without its spread, its floor and its confidence', async () => {
    const evidence = await evidenceOf(register, 'annexe');
    const html = renderDocument(evidence, FONTS);
    const { value, t } = words('fr');
    const articles = [...html.matchAll(/<article class="whole"><h3>[\s\S]*?<\/article>/g)].map(([article]) => article);
    for (const session of quotedSessions(readContents(evidence))) {
      const own = articles.filter((article) => textOf(article).startsWith(session.value.scenario.label));
      expect(own).toHaveLength(1);
      for (const { metricId, unit, median, mad, floor, confidence } of Object.values(session.reading.figures)) {
        const measured = `${bare(value(median, unit))} ± ${bare(value(mad, unit))}`;
        const row = rowsOf(own[0]!).find((cells) => cells[0] === t.metrics[metricId]);
        const known =
          confidence === null
            ? [t.measured.noFloor, 'ne se reproduit pas encore']
            : [floor.status === 'established' ? bare(value(floor.value, unit)) : t.measured.noFloor, t.confidence[confidence]];
        expect(row).toEqual(expect.arrayContaining([measured, ...known]));
      }
    }
    // everywhere else a measured value is written with its spread beside it.
    const elsewhere = rowWith(html, '932 ko').filter((cells) => cells[0] !== t.metrics.transferred_bytes);
    expect(elsewhere).toHaveLength(2);
    for (const cells of elsewhere) expect(cells.join(' ')).toContain('932 ko ± 1,0 ko');
  });

  it('holds each page against the limits of balise.yml, and names who let one through', async () => {
    const html = await draw('annexe');
    const [over] = rowWith(html, 'Accueil', 'Octets transférés', '900 ko');
    expect(over!.join(' ')).toContain('932 ko ± 1,0 ko');
    expect(over!.join(' ')).toContain('dépassée');
    expect(over!.join(' ')).toContain('tolérée par c. morel jusqu’au 15 septembre 2026 : campagne des inscriptions');
    expect(rowWith(html, 'Demander un acte', '900 ko')[0]!.join(' ')).toContain('pas encore de plancher');
  });

  it('gives a contractual state to what was signed, and to nothing else', async () => {
    const html = await draw('annexe');
    const [signed] = rowWith(html, "La page d'accueil ne dépasse pas 850 ko");
    expect(signed!.join(' ')).toMatch(/signé le 1er juillet 2026.*-9,6 % non tenu$/);
    const [proposed] = rowWith(html, "La demande d'acte de naissance ne dépasse pas 45 requêtes.");
    expect(proposed!.join(' ')).toMatch(/proposition.*respecté aujourd’hui$/);
  });

  it('grades nothing on script time, and holds it to nothing', async () => {
    const html = await draw('annexe', SCRIPTS);
    const rows = rowWith(html, 'Temps JS').map((cells) => cells.join(' '));
    // one on each page, its limit and its commitment.
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.includes('non évaluée'))).toHaveLength(1);
    expect(rows.filter((row) => row.includes('non tranché'))).toHaveLength(1);
    for (const row of rows) {
      expect(row).toContain('120 ms ± 0 ms');
      expect(row).toContain('ne se reproduit pas encore');
      expect(row).not.toMatch(/élevée|moyenne|faible|tenue?|dépassée?|respecté| %/);
    }
    // the other one is on a page that has no floor yet.
    expect(textOf(html)).toContain('1 dépassée\n2 non évaluées');
  });

  it('lists the entries it leaves out, the one that was withdrawn, and carries no name it does not need', async () => {
    const html = await draw('annexe');
    const text = textOf(html);
    expect(text).toContain('3 entrées sont là sans leur contenu');
    expect(text).toContain('L’entrée 22 a été écartée : la page était en maintenance');
    expect(html).not.toContain('n. perrin');
    expect(html).toContain('c. morel');
  });
});

describe('what is left out', () => {
  it('is told: a page that was measured and that balise.yml no longer names', async () => {
    const other = new TestRegister();
    await other.measured({ ...scenarioOf('accueil'), label: 'Accueil' }, around(842_000));
    await other.measured({ ...scenarioOf('panier'), label: 'Panier' }, around(4_200_000));
    const text = textOf(await draw('annexe', {}, other));
    expect(text).toContain('1 entrée est là sans son contenu');
    expect(text).toContain('Parmi elles, 1 mesure d’une page que balise.yml ne nomme pas : panier.');
    expect(text).not.toContain('4 200');
  });
});

describe('the execution report', () => {
  it('tells the period: the sessions above a signed threshold, and what was let through', async () => {
    const html = await draw('rapport');
    const text = textOf(html);
    expect(text).toContain('période du 1er août 2026 au 31 août 2026');
    expect(text).toContain('Une hausse au-dessus du plancher de bruit de 1,2 ko.');
    expect(rowWith(html, "La page d'accueil", '932 ko ± 1,0 ko', '850 ko', '28')).toHaveLength(1);
    expect(text).toContain('L’entrée 22 a été écartée : la page était en maintenance');
    expect(text).toContain(
      'c. morel a toléré le dépassement de la limite « Octets transférés » pour tout le service : campagne des inscriptions',
    );
    expect(text).toContain('Document établi : Annexe environnementale à l’offre, preuves aaaaaaaaaaaaaaaa');
    expect(html).not.toContain('n. perrin');
  });

  it('settles nothing on script time: no state, no change, no session above a threshold', async () => {
    const html = await draw('rapport', SCRIPTS);
    const text = textOf(html);
    expect(text).toContain('1 non tenu\n1 non tranché');
    expect(text).toContain('Cet indicateur ne se reproduit pas encore : rien ne permet de parler de changement.');
    expect(text).toContain('Les engagements sur un indicateur qui ne se reproduit pas encore ne sont pas jugés ici.');
    expect(rowWith(html, 'Moins de 90 ms').map((cells) => cells.at(-1))).toEqual(['ne se reproduit pas encore']);
    const drawing = /<svg[^>]*aria-label="[^"]*Moins de 90 ms"[\s\S]*?<\/svg>/.exec(html)![0];
    expect(drawing.match(/<circle/g)!.length).toBeGreaterThan(1);
    expect(drawing.match(/<circle[^>]*fill="#fff"/g)).toHaveLength(drawing.match(/<circle/g)!.length);
  });

  it('leaves what happened after its period sealed, and out of its figures', async () => {
    const period = { from: '2026-07-01', to: '2026-07-31' };
    const text = textOf(await draw('rapport', { period }));
    expect(text).toContain('Aucune mesure exploitable pour : Accueil, Demander un acte de naissance.');
    expect(text).toContain('29 entrées sont là sans leur contenu');
    expect(text).toContain('Parmi elles, 25 mesures faites après la période.');
    expect(text).not.toMatch(/\d ko ±/);
  });

  it('does not judge a commitment signed after the period', async () => {
    const dossier = DOSSIER.replace('signed_on: 2026-07-01', 'signed_on: 2026-09-01');
    const text = textOf(await draw('rapport', { dossier }));
    expect(text).toContain('Aucun engagement de dossier.yml n’a été signé avant la fin de la période.');
    expect(text).not.toContain('non tenu');
  });

  it('does not compare across a change of environment, and reports it', async () => {
    const moved = new TestRegister();
    const accueil = { ...scenarioOf('accueil'), label: 'Accueil' };
    await moved.measured(accueil, around(842_000));
    await moved.measured(accueil, around(931_000), { browserBuild: '142.0.0.1' });
    const text = textOf(await draw('rapport', {}, moved));
    expect(text).toContain('La première et la dernière séance n’ont pas été faites dans le même environnement');
    expect(text).toContain('l’environnement de mesure a changé (browserBuild)');
  });
});

describe('the declaration', () => {
  it('is a draft for as long as something is missing, and says what', async () => {
    const text = textOf(await draw('declaration'));
    expect(text).toContain('Projet, non publiable');
    expect(text).toContain('76 critères n’ont pas de réponse : 1.3');
    expect(text).toContain('1 sur 78 critères applicables');
    expect(text).toContain('aucune revue à ce jour');
    expect(text).toContain('n. perrin, 1er août 2026');
    expect(text).not.toContain('c. morel');
  });

  it('answers nothing on its own, whatever the measurements say', async () => {
    const silent = new TestRegister();
    await silent.measured({ ...scenarioOf('accueil'), label: 'Accueil' }, around(120_000));
    expect(textOf(await draw('declaration', {}, silent))).toContain('78 critères n’ont pas de réponse');
  });

  it('is publishable once every criterion has an answer that stands', async () => {
    const complete = new TestRegister();
    for (const { id } of rgesn2024v2.criteria) await complete.record('attestation', id, answer(id));
    const text = textOf(await draw('declaration', {}, complete));
    expect(text).toContain('Rien de ce que l’outil contrôle ne s’oppose à la publication');
    expect(text).not.toContain('non publiable');
  });

  it('keeps the wording of the referential in an english document, and marks it as french', async () => {
    const html = await draw('declaration', { locale: 'en' });
    const { statementFr } = rgesn2024v2.criteria[0]!;
    expect(textOf(html)).toContain('Draft, not publishable');
    // to the letter, but for the space before the question mark, where a line may not end.
    expect(html).toContain(`<td lang="fr">${statementFr.replaceAll("'", '&#x27;').replace(' ?', '\u00a0?')}</td>`);
  });
});

describe('axisEnd', () => {
  it.each([
    [0.08, 0.1, 2],
    [0.082, 0.1, 2],
    [0.42, 0.5, 1],
    [0.0061, 0.0075, 4],
    [3.1, 4, 1],
  ])('gives %s an axis that ends at %s, in steps with %s decimals', (high, end, decimals) => {
    const axis = axisEnd(high);
    expect(axis.end).toBeCloseTo(end, 9);
    expect(axis.decimals).toBe(decimals);
    expect(axis.end).toBeGreaterThan(high);
  });
});

describe('gatherEvidence', () => {
  it.each([
    ['rapport', DOSSIER.replace(/contract:.*\n/, ''), /`contract`/],
    ['declaration', DOSSIER.replace(/declaration:\n.*\n.*\n/, ''), /`declaration`/],
  ] as const)('refuses a %s when dossier.yml lacks what it is about', async (kind, dossier, message) => {
    await expect(evidenceOf(register, kind, { dossier })).rejects.toThrow(message);
  });

  it('refuses a balise.yml that names no page', async () => {
    const config = CONFIG.replace(/scenarios:\n[\s\S]*?runs: 5/, 'runs: 5');
    const dossier = DOSSIER.replace(/commitments:\n[\s\S]*?declaration:/, 'declaration:');
    await expect(evidenceOf(register, 'annexe', { config, dossier })).rejects.toThrow(/aucune page/);
  });
});
