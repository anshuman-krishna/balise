import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readConfig } from '@balise/budgets';
import { rgesn2024v2 as pack } from '@balise/rule-packs';
import { readAnswersFile } from '../src/answers.js';
import { readDossier } from '../src/dossier.js';

const file = (name: string) => readFileSync(join(import.meta.dirname, '../../../examples/sevre-et-loire', name), 'utf8');

it('reads the files of the example', () => {
  const read = readConfig(file('balise.yml'), 'en');
  if (read.status === 'invalid') throw new Error(JSON.stringify(read.issues));
  const { config } = read;
  expect(config.scenarios.map(({ id }) => id)).toEqual(['accueil', 'acte-naissance', 'actualites']);

  const dossier = readDossier(file('dossier.yml'), config, 'en');
  expect(dossier).toMatchObject({ status: 'ok', dossier: { example: true, commitments: [{}, {}, { metric: 'js_time_ms', threshold: 100 }] } });
  expect(readAnswersFile(file('reponses.yml'), pack, 'en')).toMatchObject({ status: 'ok' });
});
