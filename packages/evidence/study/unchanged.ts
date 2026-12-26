import { METRIC_UNIT, type AggregatedMetric, type AggregatedMetrics, type MetricId, type NoiseFloor } from '@balise/schemas';
import { aggregateRuns, classifyDelta, computeNoiseFloor, getAggregatedMetric, median, spreadOf } from '@balise/measure-core';

/**
 * what a rule for the noise floor does to a page nobody changed, on invented
 * noise. the runs are independent and nothing moves between two sessions, so a
 * real machine gives higher rates. they depend on the shape of the noise and
 * not on its size, because every rule here grows with it.
 */

/** how far one run strays, relative to the value, which is 1. */
export const SIZE = 0.03;

/** a number between 0 and 1. */
type Chance = () => number;
const normal = (chance: Chance) => Math.sqrt(-2 * Math.log(chance())) * Math.cos(2 * Math.PI * chance());
const forOneIn = (visits: number) => (chance: Chance) => 1 + (chance() < 1 / visits ? SIZE : 0);

/** each gives what one run of a page measures. */
export const SHAPES = {
  'normal noise': (chance: Chance) => 1 + SIZE * normal(chance),
  'one run in seven is slowed': (chance: Chance) =>
    Math.exp(SIZE * normal(chance)) + (chance() < 1 / 7 ? 7 * SIZE * chance() : 0),
  'one picture of three': (chance: Chance) => 1 + SIZE * Math.floor(3 * chance()),
  'more for one visit in four': forOneIn(4),
  'more for one visit in seven': forOneIn(7),
} as const;
export type Shape = keyof typeof SHAPES;

export type Rule = (history: readonly AggregatedMetrics[], metricId: MetricId) => NoiseFloor;

const from =
  (value: (sessions: readonly AggregatedMetric[]) => number): Rule =>
  (history, metricId) => ({
    ...{ status: 'established', metricId, unit: METRIC_UNIT[metricId], sampleCount: history.length },
    value: value(history.map((session) => getAggregatedMetric(session, metricId)!)),
  });
const deviations = (factor: number) => from((sessions) => factor * median(sessions.map(({ mad }) => mad)));

/** the last one is in use. the first one was, until version 1.0-draft.2 of the methodology. */
export const RULES = {
  'MAD x 1.2': deviations(1.2),
  'MAD x 3': deviations(3),
  'MAD x 5': deviations(5),
  'middle spread': from((sessions) => median(sessions.map(spreadOf))),
  'in use': computeNoiseFloor,
} as const satisfies Record<string, Rule>;
export type RuleName = keyof typeof RULES;
export const RULE_NAMES = Object.keys(RULES) as RuleName[];

export interface Outcome {
  /** share of comparisons between two sessions of the same page that were called a change. */
  falseChanges: number;
  /** the growth, relative to the value, that is called a regression 8 times in 10. */
  seenEightInTen: number;
}

export function simulate(setting: {
  shape: Shape;
  /** runs in a session. */
  runs: number;
  /** earlier sessions. */
  history: number;
  comparisons: number;
  seed: number;
}): Record<RuleName, Outcome> {
  const chance = seeded(setting.seed);
  const draw = SHAPES[setting.shape];
  const session = () =>
    aggregateRuns(
      Array.from({ length: setting.runs }, () => ({
        pass: 'cold' as const,
        values: [{ metricId: 'transferred_bytes' as const, unit: 'bytes' as const, value: draw(chance) }],
      })),
    );
  const trials = Array.from({ length: setting.comparisons }, () => ({
    history: Array.from({ length: setting.history }, session),
    before: session().metrics[0]!,
    after: session().metrics[0]!,
  }));

  const outcome = (rule: Rule): Outcome => {
    const judged = trials.map(({ history, before, after }) => {
      const floor = rule(history, 'transferred_bytes');
      if (floor.status !== 'established') throw new Error(`${setting.history} sessions give no floor`);
      // the growth that would have carried this comparison over its floor.
      return { changed: isChange(before, after, floor), needed: floor.value - (after.median - before.median) };
    });
    const needed = judged.map((one) => one.needed).sort((one, other) => one - other);
    return {
      falseChanges: judged.filter((one) => one.changed).length / judged.length,
      seenEightInTen: needed[Math.floor(needed.length * 0.8)]!,
    };
  };
  return Object.fromEntries(RULE_NAMES.map((name) => [name, outcome(RULES[name])])) as Record<RuleName, Outcome>;
}

export function isChange(before: AggregatedMetric, after: AggregatedMetric, floor: NoiseFloor): boolean {
  return classifyDelta(before, after, floor).classification !== 'no-significant-change';
}

/** seeded, so that a table printed twice is the same table. */
function seeded(seed: number): Chance {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state + 0.5) / 4_294_967_296;
  };
}
