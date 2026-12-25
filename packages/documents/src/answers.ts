import { z } from 'zod';
import { AssessmentStatus, type RulePack } from '@balise/schemas';
import { catalogs, fill, type Locale } from '@balise/i18n';
import type { Attestation } from '@balise/evidence';
import { readFilled, type FileIssue } from './filled-in.js';

// reponses.yml: one answer for each criterion of the referential. an answer is
// a statement by a person, so the file holds none until someone writes it.

const Answer = z.union([
  AssessmentStatus.transform((status) => ({ status, justification: undefined, evidence: undefined })),
  z.strictObject({
    status: AssessmentStatus,
    justification: z.string().trim().min(1).optional(),
    evidence: z.array(z.string().trim().min(1)).optional(),
  }),
]);

const AnswersFile = z.strictObject({
  version: z.literal(1),
  referential: z.string().min(1),
  answers: z.record(z.string(), Answer),
});

export const packReference = ({ id, version }: Pick<RulePack, 'id' | 'version'>) => `${id}@${version}`;

/** the file to fill in: every criterion in its own words, and no answer. */
export function answersTemplate(pack: RulePack, locale: Locale): string {
  const { template } = catalogs[locale].documents.answers;
  const families = pack.families.map(({ id, labelFr }) =>
    [
      `\n  # ${labelFr}`,
      ...pack.criteria
        .filter((criterion) => criterion.family === id)
        .map((criterion) => `  # ${criterion.statementFr.replace(/\s+/g, ' ')}\n  ${criterion.id}: non_evalue`),
    ].join('\n'),
  );
  return [
    ...template.map((line) => `# ${line}`),
    'version: 1',
    `referential: ${packReference(pack)}`,
    'answers:',
    ...families,
    '',
  ].join('\n');
}

export type AnswersResult =
  | { status: 'ok'; answers: Omit<Attestation, 'attestedBy'>[] }
  | { status: 'invalid'; issues: FileIssue[] };

/** the answers someone gave. a criterion left at non_evalue is not an answer. */
export function readAnswersFile(source: string, pack: RulePack, locale: Locale): AnswersResult {
  const file = readFilled(source, 'reponses.yml', AnswersFile, locale);
  if (file.status === 'invalid') return file;
  const rules = catalogs[locale].documents.answers;
  const { referential, answers } = file.value;
  const issues: FileIssue[] = [];
  if (referential !== packReference(pack)) {
    issues.push({ line: file.lineOf(['referential']), message: fill(rules.otherPack, { value: referential, known: packReference(pack) }) });
  }
  const known = new Set<string>(pack.criteria.map((criterion) => criterion.id));
  for (const id of Object.keys(answers)) {
    if (!known.has(id)) issues.push({ line: file.lineOf(['answers', id]), message: fill(rules.unknown, { id }) });
  }
  if (issues.length > 0) return { status: 'invalid', issues };
  return {
    status: 'ok',
    answers: Object.entries(answers)
      .filter(([, answer]) => answer.status !== 'non_evalue')
      .map(([criterionId, { status, justification, evidence }]) => ({
        ...{ format: 'balise-attestation/1' as const, pack: referential, criterionId, status },
        ...(justification === undefined ? {} : { justification }),
        evidenceRefs: evidence ?? [],
      })),
  };
}
