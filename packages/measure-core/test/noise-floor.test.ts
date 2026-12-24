import { describe, expect, it } from 'vitest';
import type { AggregatedMetrics } from '@balise/schemas';
import { aggregateRuns } from '../src/aggregate.js';
import { classifyDelta } from '../src/classify-delta.js';
import {
  computeNoiseFloor,
  NOISE_FLOOR_MIN_HISTORY,
  PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR,
} from '../src/noise-floor.js';

function aggregation(mad: number, median = 1_258_000): AggregatedMetrics {
  return {
    pass: 'cold',
    sampleCount: 5,
    metrics: [
      {
        metricId: 'transferred_bytes',
        unit: 'bytes',
        median,
        mad,
        min: 1_250_000,
        max: 1_266_000,
        sampleCount: 5,
      },
    ],
  };
}

describe('computeNoiseFloor', () => {
  it('is not established below the minimum history', () => {
    const history = Array.from({ length: NOISE_FLOOR_MIN_HISTORY - 1 }, () => aggregation(6_000));
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    expect(floor.status).toBe('insufficient-history');
    if (floor.status === 'insufficient-history') {
      expect(floor.sampleCount).toBe(NOISE_FLOOR_MIN_HISTORY - 1);
      expect(floor.requiredCount).toBe(NOISE_FLOOR_MIN_HISTORY);
    }
  });

  it('scales the median of historical MADs once history suffices', () => {
    const history = Array.from({ length: 25 }, () => aggregation(6_000));
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    expect(floor.status).toBe('established');
    if (floor.status === 'established') {
      expect(floor.value).toBeCloseTo(PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR * 6_000, 10);
      expect(floor.sampleCount).toBe(25);
      expect(floor.scalingFactor).toBe(PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR);
    }
  });

  it('uses the median of MADs, so one noisy day does not widen the floor', () => {
    const history = [
      ...Array.from({ length: 24 }, () => aggregation(6_000)),
      aggregation(500_000),
    ];
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    if (floor.status !== 'established') throw new Error('expected established floor');
    expect(floor.value).toBeCloseTo(PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR * 6_000, 10);
  });

  it('ignores history entries that lack the metric', () => {
    const missing: AggregatedMetrics = { pass: 'cold', sampleCount: 5, metrics: [] };
    const history = [...Array.from({ length: 10 }, () => aggregation(6_000)), missing];
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    expect(floor.status).toBe('insufficient-history');
    if (floor.status === 'insufficient-history') {
      expect(floor.sampleCount).toBe(10);
    }
  });

  it('honours an explicit scaling factor and minimum history', () => {
    const history = Array.from({ length: 5 }, () => aggregation(10_000));
    const floor = computeNoiseFloor(history, 'transferred_bytes', {
      scalingFactor: 2,
      minHistory: 5,
    });
    if (floor.status !== 'established') throw new Error('expected established floor');
    expect(floor.value).toBe(20_000);
    expect(floor.scalingFactor).toBe(2);
  });

  // characterisation, not endorsement. the floor is derived from measured
  // dispersion, so a metric that barely varies gets a floor near zero and then
  // any jitter at all clears it. on a real page js_execution_ms is the metric
  // most likely to land here. whether a floor should have an absolute minimum
  // per metric is open in METHODOLOGY.md section 12 and is not decided here.
  it('collapses toward zero when a metric barely varies', () => {
    const history = Array.from({ length: 25 }, () => aggregation(0.05, 0.4));
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    if (floor.status !== 'established') throw new Error('expected established floor');
    expect(floor.value).toBeCloseTo(0.06, 10);

    const before = aggregation(0.05, 0.4).metrics[0]!;
    const after = aggregation(0.05, 0.5).metrics[0]!;
    // a tenth of a unit is a regression against a floor this narrow
    expect(classifyDelta(before, after, floor).classification).toBe('regression');
  });

  it('is exactly zero when a metric does not vary at all', () => {
    const history = Array.from({ length: 25 }, () => aggregation(0, 84));
    const floor = computeNoiseFloor(history, 'transferred_bytes');
    if (floor.status !== 'established') throw new Error('expected established floor');
    expect(floor.value).toBe(0);
  });

  // characterisation, not endorsement: how often the rule calls an unchanged
  // scenario changed, on noise shaped like a bell. METHODOLOGY.md 11.1 quotes
  // these for whoever signs the factor.
  it.each([
    [PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR, 0.38, 0.47],
    [2, 0.16, 0.24],
    [3, 0.04, 0.08],
    [4, 0.005, 0.03],
  ])('at a factor of %s, calls between %s and %s of unchanged comparisons a change', (scalingFactor, low, high) => {
    const noise = gaussian(20_261_224);
    const session = () =>
      aggregateRuns(
        Array.from({ length: 5 }, () => ({
          pass: 'cold' as const,
          values: [{ metricId: 'js_execution_ms' as const, unit: 'ms' as const, value: 100 + 3 * noise() }],
        })),
      );

    const comparisons = 1_500;
    let changed = 0;
    for (let index = 0; index < comparisons; index += 1) {
      const history = Array.from({ length: NOISE_FLOOR_MIN_HISTORY }, session);
      const floor = computeNoiseFloor(history, 'js_execution_ms', { scalingFactor });
      const verdict = classifyDelta(session().metrics[0]!, session().metrics[0]!, floor);
      if (verdict.classification !== 'no-significant-change') changed += 1;
    }
    expect(changed / comparisons).toBeGreaterThan(low);
    expect(changed / comparisons).toBeLessThan(high);
  });
});

/** a seeded source of normal deviates, so the simulation gives one answer. */
function gaussian(seed: number): () => number {
  let state = seed;
  const uniform = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state + 0.5) / 4_294_967_296;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}
