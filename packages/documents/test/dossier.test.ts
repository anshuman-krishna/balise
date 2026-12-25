import { describe, expect, it } from 'vitest';
import { readConfig } from '@balise/budgets';
import type { Locale } from '@balise/i18n';
import { readDossier } from '../src/dossier.js';
import { CONFIG, DOSSIER } from './build.js';

const parsed = readConfig(CONFIG);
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
    const result = readDossier(DOSSIER, config, 'fr');
    expect(result).toMatchObject({
      status: 'ok',
      dossier: {
        contract: { reference: '2025-DSI-007', clause: '12.3' },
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
      { line: 4, message: expect.stringContaining('`byuer`: ') },
    ]);
  });

  it('refuses a limit in the wrong unit, a page nobody measures and an id used twice', () => {
    expect(issues('at_most: 850KB', 'at_most: 850')).toEqual([
      { line: 13, message: '`850` does not read as a limit here, it should look like 900KB' },
    ]);
    expect(issues('page: acte-naissance', 'page: acte')).toEqual([
      { line: 17, message: '`acte` is not a page of balise.yml' },
    ]);
    expect(issues('id: acte-requetes', 'id: accueil-poids')).toEqual([
      { line: 15, message: '`accueil-poids` names two commitments' },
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

  it('says it in french to who asks in french', () => {
    expect(issues('page: acte-naissance', 'page: acte', 'fr')[0]!.message).toBe("`acte` n'est pas une page de balise.yml");
  });
});
