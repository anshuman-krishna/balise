import type { AggregatedMetric, NoiseFloor } from '@balise/schemas';
import { aggregateRuns, classifyDelta, computeNoiseFloor, NOISE_FLOOR_MIN_HISTORY } from '@balise/measure-core';

/**
 * what the noise floor rule does to a page nobody changed, on invented noise.
 *
 * it assumes that runs are independent draws from one distribution, that
 * nothing moves between two sessions, and that the history is the least that
 * establishes a floor. a real machine does move between sessions, so on a real
 * metric the rates are higher. they depend on the shape of the noise and not on
 * its size, because the floor scales with it.
 */

export type Shape = 'normal' | 'slow tail';

/** how far one run strays, relative to the value, which is 1. */
export const SPREAD = 0.03;

export interface Outcome {
  factor: number;
  /** share of comparisons between two sessions of the same page that were called a change. */
  falseChanges: number;
  /** the growth, relative to the value, that is called a regression 8 times in 10. */
  seenEightInTen: number;
}

export function simulate(setting: {
  shape: Shape;
  /** runs in a session. */
  runs: number;
  /** each is what the median of the past MADs is multiplied by. */
  factors: readonly number[];
  comparisons: number;
  seed: number;
}): Outcome[] {
  const draw = drawer(setting.shape, setting.seed);
  const session = () =>
    aggregateRuns(
      Array.from({ length: setting.runs }, () => ({
        pass: 'cold' as const,
        values: [{ metricId: 'js_execution_ms' as const, unit: 'ms' as const, value: draw() }],
      })),
    );
  const trials = Array.from({ length: setting.comparisons }, () => ({
    history: Array.from({ length: NOISE_FLOOR_MIN_HISTORY }, session),
    before: session().metrics[0]!,
    after: session().metrics[0]!,
  }));

  return setting.factors.map((factor) => {
    const judged = trials.map(({ history, before, after }) => {
      const floor = computeNoiseFloor(history, 'js_execution_ms', { scalingFactor: factor });
      return {
        changed: isChange(before, after, floor),
        // the growth that would have carried this comparison over its floor.
        needed: (floor.status === 'established' ? floor.value : Infinity) - (after.median - before.median),
      };
    });
    const needed = judged.map((one) => one.needed).sort((a, b) => a - b);
    return {
      factor,
      falseChanges: judged.filter((one) => one.changed).length / judged.length,
      seenEightInTen: needed[Math.floor(needed.length * 0.8)]!,
    };
  });
}

export function isChange(before: AggregatedMetric, after: AggregatedMetric, floor: NoiseFloor): boolean {
  return classifyDelta(before, after, floor).classification !== 'no-significant-change';
}

/** seeded, so that a table printed twice is the same table. */
function drawer(shape: Shape, seed: number): () => number {
  let state = seed;
  const uniform = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state + 0.5) / 4_294_967_296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  if (shape === 'normal') return () => 1 + SPREAD * normal();
  // one run in seven is slowed by something else, by up to seven times the spread.
  return () => Math.exp(SPREAD * normal()) + (uniform() < 1 / 7 ? 7 * SPREAD * uniform() : 0);
}
