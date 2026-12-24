import type { AggregatedMetrics, MetricId, NoiseFloor } from '@balise/schemas';
import { getAggregatedMetric } from './aggregate.js';
import { median } from './statistics.js';

/** provisional: METHODOLOGY.md section 12, decision 1. `pnpm study:floor` shows what it costs. */
export const PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR = 1.2;

/**
 * metrics that fail the reproducibility test of METHODOLOGY.md section 11: a
 * page nobody changed gets different verdicts. whatever shows such a verdict
 * says that it is not evidence.
 */
export const NOT_REPRODUCIBLE: readonly MetricId[] = ['js_execution_ms'];

/** minimum historical aggregations before a floor exists (methodology rule 8). */
export const NOISE_FLOOR_MIN_HISTORY = 20;

export interface NoiseFloorOptions {
  scalingFactor?: number;
  minHistory?: number;
}

/**
 * the noise floor for a metric on a scenario: the median of historical mads,
 * scaled. not a fixed percentage, not guessed. with insufficient history the
 * floor is not established, everything on the scenario is low confidence, and
 * no verdict or budget failure can rest on it.
 */
export function computeNoiseFloor(
  history: readonly AggregatedMetrics[],
  metricId: MetricId,
  options: NoiseFloorOptions = {},
): NoiseFloor {
  const scalingFactor = options.scalingFactor ?? PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR;
  const minHistory = options.minHistory ?? NOISE_FLOOR_MIN_HISTORY;

  const entries = history
    .map((aggregate) => getAggregatedMetric(aggregate, metricId))
    .filter((metric) => metric !== undefined);

  if (entries.length < minHistory) {
    return {
      status: 'insufficient-history',
      metricId,
      sampleCount: entries.length,
      requiredCount: minHistory,
    };
  }

  const historicalMads = entries.map((metric) => metric.mad);
  return {
    status: 'established',
    metricId,
    unit: entries[0]!.unit,
    value: scalingFactor * median(historicalMads),
    sampleCount: entries.length,
    scalingFactor,
  };
}
