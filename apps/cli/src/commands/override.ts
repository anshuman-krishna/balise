import { BUDGET_METRIC_ID, BudgetMetricKey, type BudgetScope } from '@balise/schemas';
import { sameScope, scopeLabel } from '@balise/budgets';
import { fill } from '@balise/i18n';
import { append } from '@balise/ledger';
import { OverridePayload } from '@balise/evidence';
import { UsageError, type Session } from '../io.js';
import { shortHash } from '../print.js';
import { organizationOf, requireConfig, type Workspace } from '../workspace.js';

export interface OverrideCommand {
  scope: string;
  metric: string;
  reason: string;
  by: string;
  until?: string;
  ref?: string;
}

export async function override(session: Session, workspace: Workspace, command: OverrideCommand): Promise<number> {
  const { io, t } = session;
  const { rules } = requireConfig(session, workspace);
  const metric = BudgetMetricKey.safeParse(command.metric);
  if (!metric.success) {
    throw new UsageError(fill(t.cli.errors.badMetric, { metric: command.metric, known: BudgetMetricKey.options.join(', ') }));
  }
  const scope = scopeOf(command.scope);
  const limits = rules.filter((rule) => rule.metricId === BUDGET_METRIC_ID[metric.data]);
  if (!limits.some((rule) => sameScope(rule.scope, scope))) {
    const known = [...new Set(limits.map((rule) => scopeLabel(rule.scope)))].join(', ');
    throw new UsageError(
      fill(known === '' ? t.cli.errors.noLimit : t.cli.errors.noLimitThere, { metric: command.metric, scope: command.scope, known }),
    );
  }
  const until = command.until === undefined ? undefined : new Date(`${command.until}T23:59:59.000Z`);
  if (until !== undefined && Number.isNaN(until.getTime())) {
    throw new UsageError(fill(t.cli.errors.badDate, { value: command.until! }));
  }
  const payload = OverridePayload.parse({
    scope,
    metricId: BUDGET_METRIC_ID[metric.data],
    reason: command.reason,
    by: command.by,
    ...(until === undefined ? {} : { expiresAt: until.toISOString() }),
    ...(command.ref === undefined ? {} : { requestedIn: command.ref }),
  });
  const entry = await append(
    workspace.register,
    { organizationId: await organizationOf(workspace), kind: 'budget_override', refId: command.scope, payload },
    { now: io.now },
  );
  io.out(fill(t.cli.override.recorded, { hash: shortHash(entry.entryHash) }));
  return 0;
}

function scopeOf(text: string): BudgetScope {
  if (text === 'service') return { kind: 'service' };
  if (text.startsWith('journey:')) return { kind: 'journey', journey: text.slice('journey:'.length) };
  return { kind: 'route', pattern: text };
}
