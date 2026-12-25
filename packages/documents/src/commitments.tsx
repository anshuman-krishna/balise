import { NOT_REPRODUCIBLE } from '@balise/measure-core';
import { decidingThreshold, scopeLabel } from '@balise/budgets';
import { fill } from '@balise/i18n';
import type { Commitment, LimitReading, readLimits } from './contents.js';
import { Runs } from './drawings.js';
import { pageName } from './measured.js';
import { Measured, Section, Table, type Drawn } from './parts.js';

const verdictClass = { conforme: 'met', warn: 'uncertain', breach: 'exceeded', non_evalue: 'uncertain' } as const;

export function Limits({ contents, words, limits }: Drawn & { limits: ReturnType<typeof readLimits> }) {
  const { t, metric, value, percent, day } = words;
  const { headers, verdicts, reasons } = t.limits;
  const verdictOf = ({ assessment, figure }: LimitReading) => {
    const { status, reason, withinNoise, override } = assessment;
    const notes = [
      ...(reason === undefined ? [] : [reasons[reason]]),
      ...(withinNoise ? [t.limits.withinNoise] : []),
      ...(NOT_REPRODUCIBLE.includes(figure.metricId) ? [t.measured.notReproducible] : []),
      ...(override === null || status !== 'breach'
        ? []
        : [
            override.expiresAt === undefined
              ? fill(t.limits.overrideOpen, { by: override.by, reason: override.reason })
              : fill(t.limits.override, { by: override.by, reason: override.reason, until: day(override.expiresAt) }),
          ]),
    ];
    return (
      <>
        <span className={verdictClass[status]}>{verdicts[status]}</span>
        {notes.map((note) => (
          <p key={note} className="mono soft">
            {note}
          </p>
        ))}
      </>
    );
  };
  return (
    <Section title={t.limits.title}>
      <p>
        {t.limits.lede}
        {limits.growth ? ` ${t.limits.growth}` : ''}
      </p>
      {limits.readings.length === 0 && limits.unmatched.length === 0 ? <p>{t.limits.none}</p> : null}
      {limits.unmatched.length === 0 ? null : (
        <p className="uncertain">
          {fill(t.limits.unmatched, {
            scopes: [...new Set(limits.unmatched.map((rule) => scopeLabel(rule.scope)))].join(', '),
          })}
        </p>
      )}
      {limits.readings.length === 0 ? null : (
        <Table
          label={t.limits.title}
          columns={[
            { head: headers.page },
            { head: headers.metric },
            { head: headers.limit, figure: true },
            { head: headers.measured, figure: true },
            { head: headers.margin, figure: true },
            { head: headers.verdict, width: '46mm' },
          ]}
          rows={limits.readings.map((reading) => {
            const { page, assessment, figure } = reading;
            const { rule } = assessment;
            const threshold = decidingThreshold(rule)!.value;
            return {
              key: `${page.id} ${page.profile} ${page.pass} ${rule.line}`,
              cells: [
                <>
                  {pageName(page, contents, words)}
                  {rule.scope.kind === 'service' ? <p className="mono soft">{t.limits.service}</p> : null}
                </>,
                metric(figure.metricId),
                <>
                  <span className="nowrap">{value(threshold, figure.unit)}</span>
                  {rule.fail === null || rule.warn === null ? null : (
                    <p className="soft">{fill(t.limits.warnAt, { value: value(rule.warn.value, figure.unit) })}</p>
                  )}
                </>,
                <Measured figure={figure} words={words} />,
                <span className="nowrap">{percent((threshold - figure.median) / threshold)}</span>,
                verdictOf(reading),
              ],
            };
          })}
        />
      )}
    </Section>
  );
}

/** what was signed, or what is proposed, against the session the document quotes. */
export function CommitmentTable({ words, commitments }: Pick<Drawn, 'words'> & { commitments: readonly Commitment[] }) {
  const { t, metric, value, percent, day, pass } = words;
  const { headers } = t.commitments;
  return (
    <Table
      label={t.commitments.title}
      columns={[
        { head: headers.commitment },
        { head: headers.threshold, figure: true },
        { head: headers.measured, width: '41mm' },
        { head: headers.margin, figure: true },
        { head: headers.state, width: '30mm' },
      ]}
      rows={commitments.map((commitment) => {
        const { figure, margin, state, signed, metricId, unit, threshold } = commitment;
        const states = signed ? t.commitments.signed : t.commitments.proposed;
        return {
          key: commitment.id,
          cells: [
            <>
              <p>{commitment.text}</p>
              <p className="mono soft">
                {fill(t.commitments.basis, {
                  page: commitment.measuredOn.label,
                  metric: metric(metricId),
                  profile: commitment.profile,
                  pass: pass(commitment.pass),
                })}
              </p>
              <p className="mono soft">
                {signed ? fill(t.commitments.signedOn, { date: day(commitment.signedOn!) }) : t.commitments.proposal}
              </p>
            </>,
            <span className="nowrap">{value(threshold, unit)}</span>,
            figure === null ? null : (
              <>
                <p className="mono">
                  <Measured figure={figure} words={words} />
                </p>
                <Runs figure={figure} limit={threshold} />
              </>
            ),
            margin === null ? null : <span className="nowrap">{percent(margin)}</span>,
            <>
              <span className={state === 'met' ? 'met' : state === 'exceeded' ? 'exceeded' : 'uncertain'}>{states[state]}</span>
              {commitment.withinNoise ? <p className="mono soft">{t.commitments.withinNoise}</p> : null}
              {NOT_REPRODUCIBLE.includes(metricId) ? <p className="mono uncertain">{t.commitments.scriptTime}</p> : null}
            </>,
          ],
        };
      })}
    />
  );
}
