import { fill } from '@balise/i18n';
import { verifyRegister, type RegisterCheck, type RegisterFinding } from '@balise/evidence';
import { METRIC_UNIT } from '@balise/schemas';
import type { Session } from '../io.js';
import { measured, table } from '../print.js';
import { readRecorded, type Workspace } from '../workspace.js';

export async function verify(session: Session, workspace: Workspace): Promise<number> {
  const { io, t } = session;
  const strings = t.cli.verify;
  const { owner } = await readRecorded(session, workspace);
  const result = await verifyRegister(await workspace.register.read(owner), workspace.register.getCapture);

  io.out(fill(strings.register, { owner, entries: result.entries }));
  io.out(registerReport(session, result));
  io.out(strings.limits);
  return result.findings.length === 0 ? 0 : 1;
}

export function registerReport(session: Session, result: RegisterCheck): string {
  const strings = session.t.cli.verify;
  const problems = (...checks: RegisterFinding['check'][]) => {
    const count = result.findings.filter((finding) => checks.includes(finding.check)).length;
    return count === 0 ? null : fill(strings.problems, { count });
  };
  const summary = table([
    [strings.chain, problems('chain', 'unreadable') ?? fill(strings.chainIntact, { head: result.head ?? '-' })],
    [strings.captures, problems('capture-missing', 'capture-altered') ?? fill(strings.capturesOk, { count: result.captures })],
    [strings.metrics, problems('metric') ?? fill(strings.metricsOk, { count: result.metrics })],
  ]);
  const rows = result.findings.map((finding) => [
    fill(strings.entry, { sequence: finding.sequence }),
    findingText(session, finding),
  ]);
  return rows.length === 0 ? summary : `${summary}\n\n${table(rows)}`;
}

function findingText({ t, locale }: Session, finding: RegisterFinding): string {
  const texts = t.cli.verify.findings;
  switch (finding.check) {
    case 'chain':
      return texts[finding.reason];
    case 'capture-missing':
      return fill(texts.captureMissing, { run: finding.run });
    case 'capture-altered':
      return fill(texts.captureAltered, { run: finding.run });
    case 'unreadable':
      return fill(texts.unreadable, { detail: finding.detail });
    case 'metric': {
      const unit = METRIC_UNIT[finding.metricId];
      return fill(texts.metric, {
        run: finding.run,
        metric: t.metrics[finding.metricId],
        recorded: measured(finding.recorded, unit, locale),
        recomputed: measured(finding.recomputed, unit, locale),
      });
    }
  }
}
