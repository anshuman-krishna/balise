import { z } from 'zod';
import { AssessmentStatus, type RulePack } from '@balise/schemas';
import { readFilled, rule, text, version, type FileIssue } from '@balise/budgets';
import { catalogs, fill, type Locale } from '@balise/i18n';
import type { Attestation } from '@balise/evidence';

// reponses.yml: one answer for each criterion of the referential. an answer is
// a statement by a person, so the file holds none until someone writes it.

export const ANSWERS_FILE = 'reponses.yml';

export const packReference = ({ id, version }: Pick<RulePack, 'id' | 'version'>) => `${id}@${version}`;

const Answer = z.preprocess(
  (written) => (typeof written === 'string' ? { status: written } : written),
  z.strictObject({ status: AssessmentStatus, justification: text.optional(), evidence: z.array(text).default([]) }),
);

const answersFile = (pack: RulePack) => {
  const reference = packReference(pack);
  const known = new Set<string>(pack.criteria.map(({ id }) => id));
  const criterion = z.string().refine((id) => known.has(id), rule('criterion', { pack: reference }));
  return z.strictObject({
    version,
    referential: text.refine((written) => written === reference, rule('referential', { known: reference })),
    answers: z.record(criterion, Answer),
  });
};

/** what someone answered, before a name is put to it. `non_evalue` takes an earlier answer back. */
export type GivenAnswer = Omit<Attestation, 'attestedBy'>;

export type AnswersResult = { status: 'ok'; answers: GivenAnswer[] } | { status: 'invalid'; issues: FileIssue[] };

export function readAnswersFile(source: string, pack: RulePack, locale: Locale): AnswersResult {
  const names = catalogs[locale].files;
  const file = readFilled(source, ANSWERS_FILE, answersFile(pack), locale, ([top, id, key]) => {
    if (top !== 'answers' || id === undefined) return undefined;
    return key === undefined ? fill(names.criterion, { id }) : fill(names.criterionKey, { id, key });
  });
  if (file.status === 'invalid') return file;
  const { referential, answers } = file.value;
  return {
    status: 'ok',
    answers: Object.entries(answers).map(([criterionId, { status, justification, evidence }]) => ({
      ...{ format: 'balise-attestation/1', pack: referential, criterionId, status, evidenceRefs: evidence },
      ...(justification === undefined ? {} : { justification }),
    })),
  };
}

/** the file to fill in: every criterion in its own words, and no answer. */
export function answersTemplate(pack: RulePack, locale: Locale): string {
  const families = pack.families.map(({ id, labelFr }) => [
    `\n  # ${labelFr}`,
    ...pack.criteria
      .filter((criterion) => criterion.family === id)
      .map((criterion) => `  # ${criterion.statementFr.replace(/\s+/g, ' ')}\n  ${criterion.id}: non_evalue`),
  ]);
  return [
    ...catalogs[locale].files.answers.map((line) => `# ${line}`),
    'version: 1',
    `referential: ${packReference(pack)}`,
    'answers:',
    ...families.flat(),
    '',
  ].join('\n');
}
