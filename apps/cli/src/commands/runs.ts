import { fill } from '@balise/i18n';
import { compareSessions, isMeasured, type MeasuredSession, type ReadSession } from '@balise/evidence';
import type { Session } from '../io.js';
import { scenarioTitle } from '../figures.js';
import { measured, shortHash, signed, table, when } from '../print.js';
import { readRecorded, type Workspace } from '../workspace.js';

export async function runs(session: Session, workspace: Workspace): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.runs;
  const { register, series } = await readRecorded(session, workspace);

  for (const one of series) {
    let previous: MeasuredSession | undefined;
    const rows = one.sessions.map((current) => {
      const [change, verdict] = changeSince(session, previous, current);
      if (isMeasured(current)) previous = current;
      const figure = isMeasured(current) ? current.reading.figures.transferred_bytes : undefined;
      return [
        String(current.sequence),
        shortHash(current.hash),
        when(current.at, locale),
        figure === undefined ? '-' : measured(figure.median, figure.unit, locale),
        figure === undefined ? '' : `± ${measured(figure.mad, figure.unit, locale)}`,
        change,
        verdict,
      ];
    });
    const header = [strings.entry, strings.hash, strings.date, t.metrics.transferred_bytes, '', strings.change, strings.verdict];
    io.out(`${scenarioTitle(session, one.scenario)}\n${table([header, ...rows], '>  >>>')}\n`);
  }
  for (const { sequence, reason } of register.withdrawn) io.out(fill(strings.withdrawn, { sequence, reason }));
  return 0;
}

function changeSince(session: Session, before: MeasuredSession | undefined, after: ReadSession): [string, string] {
  const { t, locale } = session;
  if (!isMeasured(after)) return ['', t.cli.runs.noFigure];
  if (before === undefined) return ['', t.cli.runs.first];
  const comparison = compareSessions(before, after);
  if (comparison.status === 'different-environments') {
    const fields = comparison.fields.map((field) => t.fingerprint.fields[field]).join(', ');
    return ['', fill(t.cli.runs.differentEnvironments, { fields })];
  }
  const delta = comparison.status === 'compared' ? comparison.deltas.find((one) => one.metricId === 'transferred_bytes') : undefined;
  if (delta === undefined) return ['', ''];
  return [signed(delta.value, delta.unit, locale), verdictText(session, delta.classification)];
}

export function verdictText({ t }: Session, classification: 'regression' | 'improvement' | 'no-significant-change' | 'indeterminate'): string {
  const { checkRun } = t;
  return {
    regression: checkRun.verdictRegression,
    improvement: checkRun.verdictImprovement,
    'no-significant-change': checkRun.verdictNoSig,
    indeterminate: checkRun.verdictIndeterminate,
  }[classification];
}
