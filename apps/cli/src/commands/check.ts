import type { BudgetAssessment } from '@balise/schemas';
import { checkTitle, scopeLabel, summariseCheck } from '@balise/budgets';
import { fill } from '@balise/i18n';
import { NOT_REPRODUCIBLE } from '@balise/measure-core';
import { assessBudgets, isMeasured, latestMeasured, type MeasuredSession, type Series } from '@balise/evidence';
import type { Session } from '../io.js';
import { measured, shortHash, table, when } from '../print.js';
import { readRecorded, requireConfig, type Workspace } from '../workspace.js';

/**
 * the session a change is held against: the last one measured on that branch
 * before this one, or the one a hash names.
 */
export function baselineOf(series: Series, candidate: MeasuredSession, against: string): MeasuredSession | undefined {
  return series.sessions
    .filter(isMeasured)
    .filter((one) => one.sequence < candidate.sequence)
    .filter((one) => one.value.source.branch === against || (against.length >= 8 && one.hash.startsWith(against)))
    .at(-1);
}

export async function check(session: Session, workspace: Workspace, options: { against?: string }): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.check;
  const config = requireConfig(session, workspace);
  const { register, series } = await readRecorded(session, workspace);
  const { against } = options;

  const sessions = series.flatMap((one) => {
    const candidate = latestMeasured(one);
    if (candidate === undefined) return [];
    return [{ candidate, baseline: against === undefined ? undefined : baselineOf(one, candidate, against) }];
  });
  const { sessions: held, unmatched } = assessBudgets({
    config,
    sessions,
    overrides: register.overrides,
    at: io.now().toISOString(),
  });
  const assessments = held.flatMap((one) => one.assessments);
  const summary = summariseCheck(assessments, config.check);

  for (const [index, { candidate, baseline }] of sessions.entries()) {
    const { scenario } = candidate.value;
    const own = held[index]!.assessments;
    if (own.length === 0) continue;
    io.out(`${scenario.label} · ${scenario.profile} · ${shortHash(candidate.hash)}`);
    if (baseline !== undefined) {
      const { branch } = baseline.value.source;
      io.out(`  ${fill(strings.baseline, { hash: shortHash(baseline.hash), date: when(baseline.at, locale), branch: branch ?? '-' })}`);
    } else if (against !== undefined) {
      io.out(`  ${fill(strings.noBaseline, { branch: against })}`);
    }
    io.out(`${table(own.map((assessment) => assessmentRow(session, assessment)), '  >')}\n`);
  }
  for (const rule of unmatched) io.out(fill(strings.unmatched, { scope: scopeLabel(rule.scope), line: rule.line }));
  if (assessments.length === 0) {
    io.out(strings.nothing);
    return 1;
  }
  io.out(checkTitle(summary, assessments, t.checkRun));
  return summary.conclusion === 'failure' ? 1 : 0;
}

function assessmentRow(session: Session, assessment: BudgetAssessment): string[] {
  const { t, locale } = session;
  const strings = t.cli.check;
  const { rule, unit, observed, headroom, override } = assessment;
  const limit = rule.fail ?? rule.warn;
  const notes = [
    limit === null ? '' : fill(strings.limit, { threshold: limit.sourceText }),
    headroom === null
      ? ''
      : fill(headroom < 0 ? strings.past : strings.left, { value: measured(Math.abs(headroom), unit, locale) }),
    assessment.withinNoise ? strings.withinNoise : '',
    assessment.reason === undefined ? '' : t.checkRun.notEvaluated[assessment.reason],
    NOT_REPRODUCIBLE.includes(rule.metricId) ? t.checkRun.notReproducibleTag : '',
    override === null ? '' : fill(strings.override, { by: override.by, reason: override.reason }),
  ];
  return [
    t.checkRun.statusLabels[assessment.status],
    rule.kind === 'relative' ? `${t.metrics[rule.metricId]}, ${t.checkRun.relativeMetric}` : t.metrics[rule.metricId],
    observed === null ? '-' : measured(observed, unit, locale),
    notes.filter((note) => note !== '').join(', '),
  ];
}
