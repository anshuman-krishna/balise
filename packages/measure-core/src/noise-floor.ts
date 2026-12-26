import type { AggregatedMetric, AggregatedMetrics, MetricId, NoiseFloor } from '@balise/schemas';
import { getAggregatedMetric } from './aggregate.js';

/**
 * metrics that fail the reproducibility test of METHODOLOGY.md section 11: a
 * page nobody changed gets different verdicts. whatever shows such a verdict
 * says that it is not evidence.
 */
export const NOT_REPRODUCIBLE: readonly MetricId[] = ['js_execution_ms'];

/** fewer earlier sessions than this give no floor. ADR 0019 has the study behind the three numbers. */
export const NOISE_FLOOR_MIN_HISTORY = 10;
/** older sessions than these say how noisy the page used to be. */
export const NOISE_FLOOR_WINDOW = 20;
/** the part of the earlier sessions that stay within the floor. */
export const NOISE_FLOOR_SHARE = 0.75;

/** from the lightest run of a session to the heaviest. */
export const spreadOf = ({ min, max }: Pick<AggregatedMetric, 'min' | 'max'>): number => max - min;

/**
 * how far a metric of a page moves while nobody changes it: the spread that
 * three of its last sessions in four stay within. a median absolute deviation
 * does not see what fewer than half of the runs do, and a page that picks one
 * of three pictures would be called changed every second time.
 *
 * `history` holds the sessions before the one in question, oldest first.
 */
export function computeNoiseFloor(history: readonly AggregatedMetrics[], metricId: MetricId): NoiseFloor {
  const entries = history
    .map((aggregate) => getAggregatedMetric(aggregate, metricId))
    .filter((metric) => metric !== undefined)
    .slice(-NOISE_FLOOR_WINDOW);
  const sampleCount = entries.length;
  if (sampleCount < NOISE_FLOOR_MIN_HISTORY) {
    return { status: 'insufficient-history', metricId, sampleCount, requiredCount: NOISE_FLOOR_MIN_HISTORY };
  }
  const spreads = entries.map(spreadOf).sort((one, other) => one - other);
  const value = spreads[Math.ceil(NOISE_FLOOR_SHARE * sampleCount) - 1]!;
  return { status: 'established', metricId, unit: entries[0]!.unit, value, sampleCount };
}
