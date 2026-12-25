import { describe, expect, it } from 'vitest';
import { locales, type Locale } from '@balise/i18n';
import { rgesn2024v2 as pack } from '@balise/rule-packs';
import { answersTemplate, readAnswersFile } from '../src/answers.js';

const file = (answers: string) => `version: 1\nreferential: rgesn@2024.2\nanswers:\n${answers}`;

const issues = (source: string, locale: Locale = 'en') => {
  const result = readAnswersFile(source, pack, locale);
  return result.status === 'invalid' ? result.issues : [];
};

describe('the answers to fill in', () => {
  it.each(locales)('hold the 78 criteria in the words of the referential, and no answer (%s)', (locale) => {
    const template = answersTemplate(pack, locale);
    const result = readAnswersFile(template, pack, locale);
    if (result.status === 'invalid') throw new Error(JSON.stringify(result.issues));
    expect(result.answers.map(({ criterionId }) => criterionId)).toEqual(pack.criteria.map(({ id }) => id));
    expect(result.answers).toHaveLength(78);
    expect(new Set(result.answers.map(({ status }) => status))).toEqual(new Set(['non_evalue']));
    for (const { statementFr } of pack.criteria) expect(template).toContain(statementFr.replace(/\s+/g, ' '));
  });
});

describe('readAnswersFile', () => {
  it('reads a bare answer, and one with its justification and what supports it', () => {
    const answers = file(`  1.1: conforme
  1.10: { status: non_conforme, justification: "API non documentées : voir le ticket", evidence: [audit-2026.pdf] }`);
    const base = { format: 'balise-attestation/1', pack: 'rgesn@2024.2' };
    expect(readAnswersFile(answers, pack, 'fr')).toEqual({
      status: 'ok',
      answers: [
        { ...base, criterionId: '1.1', status: 'conforme', evidenceRefs: [] },
        {
          ...{ ...base, criterionId: '1.10', status: 'non_conforme', evidenceRefs: ['audit-2026.pdf'] },
          justification: 'API non documentées : voir le ticket',
        },
      ],
    });
  });

  it('names the line and the criterion of whatever does not fit', () => {
    expect(
      issues(
        file(`  1.1: oui
  1.2: { status: non_conforme, justification: }
  1.3: { statut: conforme }
  1.11: conforme`),
        'fr',
      ),
    ).toEqual([
      {
        line: 4,
        message:
          "critère 1.1, `status` n'accepte pas `oui`. au choix : conforme, partiellement_conforme, non_conforme, non_applicable, non_evalue",
      },
      { line: 5, message: 'critère 1.2, `justification` est vide' },
      { line: 6, message: 'critère 1.3, `status` manque' },
      { line: 6, message: 'critère 1.3 ne connaît pas `statut`. au choix : status, justification, evidence' },
      { line: 7, message: "le critère 1.11 n'existe pas dans rgesn@2024.2" },
    ]);
  });

  it('refuses a criterion answered twice, on the second line', () => {
    expect(issues(file('  1.1: conforme\n  1.2: conforme\n  1.1: non_conforme'))).toEqual([
      { line: 6, message: '`1.1` is already written further up' },
    ]);
  });

  it('refuses the answers to another edition of the referential', () => {
    expect(issues(file('  1.1: conforme').replace('2024.2', '2022.1'))).toEqual([
      { line: 2, message: 'these answers are about rgesn@2022.1, and this version knows rgesn@2024.2' },
    ]);
  });
});
