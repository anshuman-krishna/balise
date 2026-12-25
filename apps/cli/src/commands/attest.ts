import type { BlockingFinding } from '@balise/schemas';
import { blockingFindings } from '@balise/criteria-engine';
import { ANSWERS_FILE, packReference, readAnswers, readAnswersFile } from '@balise/documents';
import { readRegister, type Attestation } from '@balise/evidence';
import { fill, fillCount } from '@balise/i18n';
import { append, canonicalise } from '@balise/ledger';
import { rgesn2024v2 as pack } from '@balise/rule-packs';
import { UsageError, type Session } from '../io.js';
import { table } from '../print.js';
import { fileProblems, organizationOf, readWritten, type Workspace } from '../workspace.js';

const said = ({ attestedBy: _by, ...answer }: Attestation) => canonicalise(answer);

/** records what is new in reponses.yml, under the name of the person who answers for it. */
export async function attest(session: Session, workspace: Workspace, { by }: { by: string }): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.attest;
  const { register } = workspace;
  const file = readAnswersFile(await readWritten(session, workspace, ANSWERS_FILE, 'balise init --answers'), pack, locale);
  if (file.status === 'invalid') throw new UsageError(fileProblems(session, ANSWERS_FILE, file.issues));

  const owner = await organizationOf(workspace);
  const { attestations } = readRegister(await register.read(owner));
  const last = new Map(
    attestations.filter(({ value }) => value.pack === packReference(pack)).map(({ value }) => [value.criterionId, value]),
  );
  // an answer someone else gave stays under their name for as long as nobody changes it.
  const fresh = file.answers.filter((answer) => {
    const before = last.get(answer.criterionId);
    return before === undefined ? answer.status !== 'non_evalue' : said(before) !== canonicalise(answer);
  });
  for (const answer of fresh) {
    const payload: Attestation = { ...answer, attestedBy: by };
    await append(register, { organizationId: owner, kind: 'attestation', refId: answer.criterionId, payload }, { now: io.now });
  }

  if (fresh.length === 0) io.out(fill(strings.unchanged, { file: ANSWERS_FILE }));
  else {
    io.out(fillCount(locale, strings.recorded, fresh.length, { by }));
    io.out(table(fresh.map(({ criterionId, status }) => [criterionId, t.documents.declaration.statuses[status]])));
  }
  const recorded = readRegister(await register.read(owner));
  const { blocking } = t.documents.declaration;
  const findings = blockingFindings(pack, readAnswers({ register: recorded }).assessments);
  for (const reason of Object.keys(blocking) as BlockingFinding['reason'][]) {
    const ids = findings.filter((finding) => finding.reason === reason).map(({ criterionId }) => criterionId);
    if (ids.length > 0) io.out(fillCount(locale, blocking[reason], ids.length, { ids: ids.join(', ') }));
  }
  if (findings.length === 0) io.out(strings.ready);
  return 0;
}
