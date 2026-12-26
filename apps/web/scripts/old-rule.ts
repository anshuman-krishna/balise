import type { AggregatedMetric, AggregatedMetrics, Confidence, MetricId, NoiseFloor } from '@balise/schemas';
import { getAggregatedMetric, median, type ConfidenceContext } from '@balise/measure-core';

// the rules the generated sample was drawn with, which were the methodology's
// until version 1.0-draft.2. they go when a measured sample replaces it.

export const MIN_HISTORY = 20;

export function oldNoiseFloor(history: readonly AggregatedMetrics[], metricId: MetricId): NoiseFloor {
  const entries = history
    .map((aggregate) => getAggregatedMetric(aggregate, metricId))
    .filter((metric) => metric !== undefined);
  const sampleCount = entries.length;
  if (sampleCount < MIN_HISTORY) return { status: 'insufficient-history', metricId, sampleCount, requiredCount: MIN_HISTORY };
  return { status: 'established', metricId, unit: entries[0]!.unit, value: 1.2 * median(entries.map(({ mad }) => mad)), sampleCount };
}

export function oldConfidence(metric: AggregatedMetric, { fingerprintStable, noiseFloor }: ConfidenceContext): Confidence {
  if (!fingerprintStable || noiseFloor?.status !== 'established' || metric.sampleCount < 3) return 'low';
  const share = metric.mad === 0 ? 0 : metric.mad / Math.abs(metric.median);
  if (metric.sampleCount >= 5 && share <= 0.05) return 'high';
  return share <= 0.15 ? 'medium' : 'low';
}
