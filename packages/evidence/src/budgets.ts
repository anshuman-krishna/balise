import type { BudgetAssessment, BudgetConfig, BudgetOverride, BudgetRule } from '@balise/schemas';
import { evaluateBudgets, scopeMatches, type ScenarioMeasurement } from '@balise/budgets';
import { compareSessions, type MeasuredSession } from './figures.js';
import type { Register } from './register.js';

export interface BudgetReading {
  assessments: BudgetAssessment[];
  /** rules that named nothing that was measured. a typo in a scope must not read as a pass. */
  unmatched: BudgetRule[];
}

/**
 * the limits of balise.yml against measured sessions, one per scenario. a
 * baseline made in another environment is left out, so a growth limit on it is
 * not evaluated rather than evaluated wrongly.
 */
export function assessBudgets(input: {
  config: BudgetConfig;
  sessions: readonly { candidate: MeasuredSession; baseline?: MeasuredSession | undefined }[];
  overrides: Register['overrides'];
  at: string;
}): BudgetReading {
  const scenarios = input.sessions.map(({ candidate, baseline }): ScenarioMeasurement => {
    const { scenario } = candidate.value;
    const comparable = baseline !== undefined && compareSessions(baseline, candidate).status === 'compared';
    return {
      id: scenario.id,
      kind: 'route',
      label: scenario.label,
      route: scenario.route,
      candidate: candidate.reading.aggregate,
      ...(comparable ? { baseline: baseline.reading.aggregate } : {}),
      floors: Object.values(candidate.reading.figures).map((figure) => figure.floor),
    };
  });
  const overrides = input.overrides.map(
    ({ value, at, hash }): BudgetOverride => ({ ...value, recordedAt: at, ledgerRef: hash }),
  );
  return {
    assessments: evaluateBudgets({ config: input.config, scenarios, overrides, evaluatedAt: input.at }),
    unmatched: input.config.rules.filter((rule) => !scenarios.some((scenario) => scopeMatches(rule.scope, scenario))),
  };
}
