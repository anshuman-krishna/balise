import { AssessmentStatus, type BlockingFinding, type CriterionAssessment } from '@balise/schemas';
import { blockingFindings, completion, isAnswered } from '@balise/criteria-engine';
import { fill } from '@balise/i18n';
import { Closing, commonNotices, Verify } from './closing.js';
import { readAnswers, readLimits } from './contents.js';
import { MeasuredPages } from './measured.js';
import { CoverPage, Pairs, Section, Table, type Drawn } from './parts.js';

const statusClass: Record<AssessmentStatus, string | undefined> = {
  conforme: 'met',
  partiellement_conforme: 'uncertain',
  non_conforme: 'exceeded',
  non_applicable: 'soft',
  non_evalue: 'soft',
};

/** what stands between these answers and a declaration that may be published. */
function Blocking({ findings, words }: { findings: readonly BlockingFinding[]; words: Drawn['words'] }) {
  const { t, count } = words;
  const reasons = Object.keys(t.declaration.blocking) as BlockingFinding['reason'][];
  return (
    <Section title={t.declaration.blockingTitle}>
      <ul>
        {reasons.map((reason) => {
          const ids = findings.filter((finding) => finding.reason === reason).map((finding) => finding.criterionId);
          return ids.length === 0 ? null : (
            <li key={reason}>{count(t.declaration.blocking[reason], ids.length, { ids: ids.join(', ') })}</li>
          );
        })}
      </ul>
    </Section>
  );
}

/** the declaration: the answers someone gave to every criterion, and the measurements beside them. */
export function Declaration({ contents, words }: Drawn) {
  const { t, day, percent, locale } = words;
  const { dossier, config } = contents;
  const { facts, declaration } = t;
  const { entity, contact } = dossier.declaration!;
  const { pack, assessments } = readAnswers(contents);
  const packName = `${pack.id.toUpperCase()} ${pack.version}`;
  const findings = blockingFindings(pack, assessments);
  const { conforme, applicable } = completion(assessments);
  const criteria = new Map(pack.criteria.map((criterion) => [criterion.id, criterion]));
  const statusOf = (assessment: CriterionAssessment): AssessmentStatus =>
    isAnswered(assessment) ? assessment.status : 'non_evalue';
  const counted = (status: AssessmentStatus, among = assessments) =>
    among.filter((assessment) => statusOf(assessment) === status).length;
  const gaps = assessments.filter((assessment) => ['partiellement_conforme', 'non_conforme'].includes(statusOf(assessment)));
  const status = (assessment: CriterionAssessment) => (
    <span className={statusClass[statusOf(assessment)]}>{declaration.statuses[statusOf(assessment)]}</span>
  );
  /** the referential is in french, and stays so in an english document. */
  const statement = (id: CriterionAssessment['criterionId']) => criteria.get(id)!.statementFr;
  const lang = locale === 'fr' ? undefined : 'fr';

  return (
    <>
      <CoverPage
        {...{ contents, words }}
        party={entity}
        partyLine={fill(t.masthead.entity, { supplier: dossier.supplier })}
        references={[packName]}
        lede={fill(t.ledes.declaration, { entity, service: config.service, pack: packName })}
        facts={[
          {
            label: facts.rate,
            value: applicable === 0 ? facts.none : percent(conforme / applicable),
            detail: fill(facts.rateBasis, { conforme, applicable }),
          },
          { label: facts.partial, value: String(counted('partiellement_conforme')) },
          { label: facts.failing, value: String(counted('non_conforme')) },
          { label: facts.unanswered, value: String(counted('non_evalue')) },
        ]}
        notices={[
          ...commonNotices(contents, words),
          ...(pack.tiersSignedOff ? [] : [fill(t.notices.tiers, { pack: packName })]),
        ]}
      >
        <p className={`status ${findings.length > 0 ? 'exceeded' : 'met'}`}>
          {findings.length > 0 ? declaration.draftStatus : declaration.readyStatus}
        </p>
      </CoverPage>
      {findings.length === 0 ? null : <Blocking findings={findings} words={words} />}
      <Section title={declaration.scopeTitle}>
        <Pairs
          rows={[
            [declaration.scope.service, config.baseUrl === null ? config.service : `${config.service}, ${config.baseUrl}`],
            [declaration.scope.entity, entity],
            [declaration.scope.contact, contact],
            [declaration.scope.framework, packName],
            [declaration.scope.hosting, dossier.hosting?.provider ?? declaration.scope.hostingUnknown],
          ]}
        />
      </Section>
      <Verify {...{ contents, words }} />
      <Section title={declaration.themesTitle}>
        <Table
          label={declaration.themesTitle}
          columns={[
            { head: declaration.theme, lang },
            ...AssessmentStatus.options.map((option) => ({ head: declaration.statuses[option], figure: true })),
            { head: declaration.total, figure: true },
          ]}
          rows={pack.families.map((family) => {
            const among = assessments.filter(({ criterionId }) => criteria.get(criterionId)!.family === family.id);
            return {
              key: family.id,
              cells: [
                family.labelFr,
                ...AssessmentStatus.options.map((option) => counted(option, among)),
                among.length,
              ],
            };
          })}
        />
      </Section>
      <Section title={declaration.gapsTitle}>
        {gaps.length === 0 ? (
          <p>{declaration.gapsNone}</p>
        ) : (
          <Table
            label={declaration.gapsTitle}
            columns={[
              { head: declaration.gapsHeaders.id },
              { head: declaration.gapsHeaders.criterion, width: '66mm', lang },
              { head: declaration.gapsHeaders.status },
              { head: declaration.gapsHeaders.justification, width: '60mm' },
            ]}
            rows={gaps.map((assessment) => ({
              key: assessment.criterionId,
              cells: [
                <span className="mono">{assessment.criterionId}</span>,
                statement(assessment.criterionId),
                status(assessment),
                assessment.justification ?? <span className="uncertain">{declaration.missing}</span>,
              ],
            }))}
          />
        )}
      </Section>
      <MeasuredPages {...{ contents, words }} limits={readLimits(contents).readings} />
      <Section title={declaration.answersTitle}>
        <Table
          label={declaration.answersTitle}
          columns={[
            { head: declaration.answersHeaders.id },
            { head: declaration.answersHeaders.criterion, width: '92mm', lang },
            { head: declaration.answersHeaders.answer },
            { head: declaration.answersHeaders.by },
          ]}
          rows={assessments.map((assessment) => ({
            key: assessment.criterionId,
            cells: [
              <span className="mono">{assessment.criterionId}</span>,
              statement(assessment.criterionId),
              status(assessment),
              assessment.attestedBy === undefined
                ? null
                : fill(declaration.byLine, { by: assessment.attestedBy, date: day(assessment.attestedAt!) }),
            ],
          }))}
        />
      </Section>
      <Closing {...{ contents, words }} />
    </>
  );
}
