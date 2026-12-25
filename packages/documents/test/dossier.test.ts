import { describe, expect, it } from 'vitest';
import { readConfig } from '@balise/budgets';
import { locales, type Locale } from '@balise/i18n';
import { dossierTemplate, readDossier } from '../src/dossier.js';
import { CONFIG, DOSSIER } from './build.js';

const parsed = readConfig(CONFIG, 'fr');
if (parsed.status === 'invalid') throw new Error('the config of these tests does not read');
const { config } = parsed;

/** the issues of a dossier in which one line was replaced. */
const issues = (before: string, after: string, locale: Locale = 'en') => {
  expect(DOSSIER).toContain(before);
  const result = readDossier(DOSSIER.replace(before, after), config, locale);
  return result.status === 'invalid' ? result.issues : [];
};

describe('readDossier', () => {
  it('reads what was signed and what is only proposed', () => {
    const result = readDossier(DOSSIER.replace('clause: 12.3 }', 'clause: 12.30 }'), config, 'fr');
    expect(result).toMatchObject({
      status: 'ok',
      dossier: {
        contract: { reference: '2025-DSI-007', clause: '12.30' },
        commitments: [
          { id: 'accueil-poids', threshold: 850_000, profile: 'mobile-4g', pass: 'cold', signedOn: '2026-07-01' },
          { id: 'acte-requetes', threshold: 45, signedOn: null },
        ],
      },
    });
  });

  it('refuses a key it does not know, on its line', () => {
    expect(issues('buyer: Métropole de Sèvre-et-Loire\ntender', 'byuer: Métropole\ntender')).toEqual([
      { line: 1, message: '`buyer` is missing' },
      { line: 4, message: expect.stringMatching(/^dossier\.yml does not know `byuer`/) },
    ]);
  });

  it('refuses a limit in the wrong unit or of zero, a page nobody measures and an id used twice', () => {
    expect(issues('at_most: 850KB', 'at_most: 850')).toEqual([
      { line: 13, message: '`commitments.at_most` does not take `850`. it is written for instance 900KB' },
    ]);
    expect(issues('at_most: 850KB', 'at_most: 0KB')).toEqual([
      { line: 13, message: expect.stringMatching(/^`commitments\.at_most` is above zero/) },
    ]);
    expect(issues('page: acte-naissance', 'page: acte')).toEqual([
      { line: 17, message: '`acte` is not a page of balise.yml' },
    ]);
    expect(issues('id: acte-requetes', 'id: accueil-poids')).toEqual([
      { line: 15, message: '`accueil-poids` is already taken further up' },
    ]);
  });

  it('refuses a commitment on a profile that is never measured', () => {
    expect(issues('at_most: 850KB', 'at_most: 850KB\n    profile: mobile-3g')).toEqual([
      { line: 11, message: '`accueil` is not measured under that profile and cache in balise.yml' },
    ]);
  });

  it('gives no hosting credit without who checked it and when', () => {
    expect(issues("provider: Hébergeur de l'Ouest", "provider: Hébergeur de l'Ouest, renewable: true")).toEqual([
      { line: 7, message: expect.stringContaining('`checked_on`') },
    ]);
  });

  it('takes the intensity of the grid as a number above zero, with its source', () => {
    const grid = (value: string) => issues('declaration:', `grid: { gco2e_per_kwh: ${value}, zone: FR, source: RTE }\ndeclaration:`);
    expect(grid('21.7')).toEqual([]);
    expect(grid('0')).toEqual([{ line: 20, message: expect.stringContaining('`grid.gco2e_per_kwh` does not take `0`') }]);
    expect(grid('faible')).toEqual([{ line: 20, message: expect.stringContaining('does not take `faible`') }]);
  });

  it('says it in french to who asks in french', () => {
    expect(issues('page: acte-naissance', 'page: acte', 'fr')[0]!.message).toBe("`acte` n'est pas une page de balise.yml");
  });
});

describe('the dossier to fill in', () => {
  it.each(locales)('lacks only the names, and reads once they are there (%s)', (locale) => {
    const template = dossierTemplate(locale);
    const empty = readDossier(template, config, locale);
    expect(empty.status === 'invalid' && empty.issues.map(({ line }) => template.split('\n')[line - 1])).toEqual([
      'supplier:',
      'buyer:',
    ]);
    const filled = template.replace('supplier:', 'supplier: Atelier Sextant').replace('buyer:', 'buyer: Métropole');
    expect(readDossier(filled, config, locale)).toMatchObject({ status: 'ok', dossier: { commitments: [] } });
  });

  it('shows optional parts that read as they stand, once their quotes are filled', () => {
    const shown = dossierTemplate('fr')
      .replace('commitments: []', 'commitments:')
      .replace(/^# ?(?=tender|contract|hosting|grid|declaration: \{)/gm, '')
      .replace(/^#(?= {2})/gm, '')
      .replaceAll('""', '"rempli"')
      .replace('supplier:', 'supplier: a')
      .replace('buyer:', 'buyer: b');
    expect(readDossier(shown, config, 'fr')).toMatchObject({
      status: 'ok',
      dossier: {
        tender: '2026-014',
        contract: { reference: '2025-007', clause: '12.3' },
        hosting: { provider: 'rempli', renewable: true, checked_on: '2026-01-31' },
        grid: { gco2e_per_kwh: 56, zone: 'FR' },
        commitments: [{ id: 'accueil-poids', threshold: 900_000, signedOn: '2026-01-31' }],
        declaration: { entity: 'rempli', contact: 'rempli' },
      },
    });
  });
});
