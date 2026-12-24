import type { BudgetAssessment, BudgetConfig, BudgetOverride, BudgetRule } from '@balise/schemas';
import { evaluateBudgets, scopeMatches, type ScenarioMeasurement } from '@balise/budgets';
import { compareSessions, type MeasuredSession } from './figures.js';
import type { Register } from './register.js';

export interface BudgetReading {
  /** what each session is held to, in the order the sessions were given. */
  sessions: { session: MeasuredSession; assessments: BudgetAssessment[] }[];
  /** rules that named nothing that was measured. a typo in a scope must not read as a pass. */
  unmatched: BudgetRule[];
}

/**
 * the limits of balise.yml against measured sessions, one per series. a
 * baseline made in another environment is left out, so a growth limit on it is
 * not evaluated rather than evaluated wrongly.
 */
export function assessBudgets(input: {
  config: BudgetConfig;
  sessions: readonly { candidate: MeasuredSession; baseline?: MeasuredSession | undefined }[];
  overrides: Register['overrides'];
  at: string;
}): BudgetReading {
  const overrides = input.overrides.map(
    ({ value, at, hash }): BudgetOverride => ({ ...value, recordedAt: at, ledgerRef: hash }),
  );
  const measuredAs = ({ candidate, baseline }: (typeof input.sessions)[number]): ScenarioMeasurement => {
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
  };
  const scenarios = input.sessions.map(measuredAs);
  return {
    // one at a time: an assessment names its page, and a page may be measured under several profiles.
    sessions: input.sessions.map(({ candidate }, index) => ({
      session: candidate,
      assessments: evaluateBudgets({
        ...{ config: input.config, overrides, evaluatedAt: input.at },
        scenarios: [scenarios[index]!],
      }),
    })),
    unmatched: input.config.rules.filter((rule) => !scenarios.some((scenario) => scopeMatches(rule.scope, scenario))),
  };
}
