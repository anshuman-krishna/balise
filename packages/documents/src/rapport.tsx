import { scopeLabel } from '@balise/budgets';
import { fill } from '@balise/i18n';
import { isMeasured, type MeasuredSession } from '@balise/evidence';
import { Closing, commonNotices, Verify } from './closing.js';
import { CommitmentTable } from './commitments.js';
import { acrossPeriod, readEvents, readLimits, type Commitment, type PeriodEvent } from './contents.js';
import { History } from './drawings.js';
import { MeasuredPages, pageName } from './measured.js';
import { CoverPage, Measured, Section, Table, type Drawn } from './parts.js';
import { dayOf } from './words.js';

/** what the sessions of a period say about one commitment, in the words of the delta kernel. */
function verdictOf({ measuredOn, metricId, unit, state }: Commitment, { words }: Drawn): string {
  const { t, value } = words;
  const { verdicts } = t.history;
  if (state === 'unsettled') return verdicts.unsettled;
  const comparison = acrossPeriod(measuredOn)!;
  if (comparison.status !== 'compared') return verdicts.environments;
  const { classification } = comparison.deltas.find((delta) => delta.metricId === metricId)!;
  const { floor } = measuredOn.current!.reading.figures[metricId];
  return fill(verdicts[classification], { floor: floor.status === 'established' ? value(floor.value, unit) : '' });
}

function CommitmentHistory({ commitment, ...drawn }: Drawn & { commitment: Commitment }) {
  const { t, count, value } = drawn.words;
  const sessions = commitment.measuredOn.covered.filter(isMeasured);
  if (sessions.length === 0) return null;
  const median = (session: MeasuredSession) => value(session.reading.figures[commitment.metricId].median, commitment.unit);
  return (
    <article className="whole">
      <h3>{commitment.text}</h3>
      {sessions.length === 1 ? (
        <p>{t.history.single}</p>
      ) : (
        <div className="drawn">
          <History commitment={commitment} sessions={sessions} words={drawn.words} />
          <p className="note">
            {count(t.history.caption, sessions.length, {
              ...{ first: median(sessions[0]!), last: median(sessions.at(-1)!) },
              verdict: verdictOf(commitment, drawn),
            })}
          </p>
        </div>
      )}
    </article>
  );
}

function AboveThreshold({ contents, words, signed }: Drawn & { signed: readonly Commitment[] }) {
  const { t, moment, value } = words;
  const { aboveHeaders: headers } = t.history;
  const judged = signed.filter(({ state }) => state !== 'unsettled');
  const above = judged.flatMap((commitment) =>
    commitment.measuredOn.covered
      .filter(isMeasured)
      .filter(
        ({ at, reading }) =>
          dayOf(at) >= commitment.signedOn! && reading.figures[commitment.metricId].median > commitment.threshold,
      )
      .map((session) => ({ session, commitment })),
  );
  return (
    <Section title={t.history.aboveTitle}>
      {judged.length === signed.length ? null : <p className="uncertain">{t.history.aboveUnsettled}</p>}
      {judged.length === 0 ? null : above.length === 0 ? (
        <p>{t.history.aboveNone}</p>
      ) : (
        <Table
          label={t.history.aboveTitle}
          columns={[
            { head: headers.date },
            { head: headers.commitment },
            { head: headers.measured, figure: true },
            { head: headers.threshold, figure: true },
            { head: headers.entry, figure: true },
          ]}
          rows={above.map(({ session, commitment }) => ({
            key: `${session.hash} ${commitment.id}`,
            cells: [
              moment(session.at),
              <>
                {commitment.text}
                <p className="mono soft">{pageName(commitment.measuredOn, contents, words)}</p>
              </>,
              <Measured figure={session.reading.figures[commitment.metricId]} words={words} />,
              <span className="nowrap">{value(commitment.threshold, commitment.unit)}</span>,
              session.sequence,
            ],
          }))}
        />
      )}
    </Section>
  );
}

function sentenceOf(event: PeriodEvent, { contents, words }: Drawn): string {
  const { t, metric } = words;
  const { events } = t.history;
  switch (event.kind) {
    case 'override': {
      const { by, scope, metricId, reason } = event.override;
      const where = scope.kind === 'service' ? t.limits.service : scopeLabel(scope);
      return fill(events.override, { by, metric: metric(metricId), scope: where, reason });
    }
    case 'withdrawn':
      return fill(events.withdrawn, { sequence: event.withdrawn.sequence, reason: event.withdrawn.reason });
    case 'environment':
      return fill(events.environment, { page: pageName(event.page, contents, words), fields: event.fields.join(', ') });
    case 'document':
      return fill(events.document, { kind: t.kinds[event.document.kind], hash: event.document.evidence.slice(0, 16) });
    case 'failed':
      return fill(events.failed, {
        ...{ page: pageName(event.page, contents, words), count: event.runs },
        required: event.required,
      });
    case 'mixed':
      return fill(events.mixed, { page: pageName(event.page, contents, words) });
  }
}

/** the report on a period of the contract: what was signed, what was measured, what happened. */
export function Rapport({ contents, words }: Drawn) {
  const { t, day, count } = words;
  const { evidence, dossier, config, pages, commitments } = contents;
  const { facts } = t;
  const period = evidence.period!;
  const reference = dossier.contract!.reference;
  const signed = commitments.filter((commitment) => commitment.signed);
  const proposals = commitments.filter((commitment) => !commitment.signed);
  const events = readEvents(contents);
  const states = (
    [
      ...([['met', facts.kept], ['exceeded', facts.missed]] as const),
      ...([['unsettled', facts.unsettled], ['unmeasured', facts.unmeasured]] as const),
    ]
  ).flatMap(([state, forms]) => {
    const some = signed.filter((commitment) => commitment.state === state).length;
    return some === 0 ? [] : [count(forms, some)];
  });

  return (
    <>
      <CoverPage
        {...{ contents, words }}
        party={dossier.supplier}
        partyLine={fill(t.masthead.holder, { reference, buyer: dossier.buyer })}
        references={[
          ...(dossier.contract!.clause === undefined ? [] : [fill(t.masthead.clause, { clause: dossier.contract!.clause })]),
          fill(t.masthead.period, { from: day(period.from), to: day(period.to) }),
        ]}
        lede={fill(t.ledes.rapport, { supplier: dossier.supplier, service: config.service })}
        facts={[
          { label: facts.period, value: fill(facts.between, { from: day(period.from), to: day(period.to) }) },
          { label: facts.sessions, value: String(pages.reduce((total, page) => total + page.covered.length, 0)) },
          {
            label: facts.pages,
            value: fill(facts.pagesValue, {
              measured: pages.filter((page) => page.current !== null).length,
              all: pages.length,
            }),
          },
          { label: facts.commitments, value: states.length === 0 ? facts.none : states },
        ]}
        notices={commonNotices(contents, words)}
      />
      <Verify {...{ contents, words }} />
      <Section title={t.commitments.title}>
        <p>{t.commitments.lede}</p>
        {signed.length === 0 ? (
          <p>{t.commitments.noneSigned}</p>
        ) : (
          <CommitmentTable words={words} commitments={signed} />
        )}
        {proposals.length === 0 ? null : (
          <>
            <h3>{t.commitments.proposalsTitle}</h3>
            <p>{t.commitments.proposalsLede}</p>
            <CommitmentTable words={words} commitments={proposals} />
          </>
        )}
      </Section>
      {signed.length === 0 ? null : (
        <Section title={t.history.title}>
          <p>{t.history.lede}</p>
          {signed.map((commitment) => (
            <CommitmentHistory key={commitment.id} {...{ contents, words, commitment }} />
          ))}
        </Section>
      )}
      {signed.length === 0 ? null : <AboveThreshold {...{ contents, words, signed }} />}
      <Section title={t.history.eventsTitle}>
        {events.length === 0 ? (
          <p>{t.history.eventsNone}</p>
        ) : (
          <Table
            label={t.history.eventsTitle}
            columns={[
              { head: t.history.eventsHeaders.date },
              { head: t.history.eventsHeaders.event },
              { head: t.history.eventsHeaders.entry, figure: true },
            ]}
            rows={events.map((event) => ({
              key: `${event.kind} ${event.sequence}`,
              cells: [
                <span className="nowrap">{words.moment(event.at)}</span>,
                sentenceOf(event, { contents, words }),
                event.sequence,
              ],
            }))}
          />
        )}
      </Section>
      <MeasuredPages {...{ contents, words }} limits={readLimits(contents).readings} />
      <Closing {...{ contents, words }} />
    </>
  );
}
