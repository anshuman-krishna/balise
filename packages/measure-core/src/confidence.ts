import type { AggregatedMetric, Confidence, NoiseFloor } from '@balise/schemas';
import { spreadOf } from './noise-floor.js';

/** what the three words mean: METHODOLOGY.md section 9. */
export const CONFIDENCE_THRESHOLDS = {
  minRunsForHigh: 5,
  minRunsForMedium: 3,
  /** how far another session could lie, as a share of the median. */
  maxSpreadForHigh: 0.05,
  maxSpreadForMedium: 0.15,
} as const;

export interface ConfidenceContext {
  // false when the runs behind this aggregate carry differing fingerprints.
  fingerprintStable: boolean;
  /** null where none was computed. required, so that a caller has to answer the question. */
  noiseFloor: NoiseFloor | null;
}

export function gradeConfidence(metric: AggregatedMetric, { fingerprintStable, noiseFloor }: ConfidenceContext): Confidence {
  const { minRunsForHigh, minRunsForMedium, maxSpreadForHigh, maxSpreadForMedium } = CONFIDENCE_THRESHOLDS;
  // runs that agree say nothing about another day. earlier sessions do.
  if (!fingerprintStable || noiseFloor?.status !== 'established' || metric.sampleCount < minRunsForMedium) return 'low';

  const spread = Math.max(spreadOf(metric), noiseFloor.value);
  // any spread around a median of zero is infinitely wide.
  const share = spread === 0 ? 0 : spread / Math.abs(metric.median);
  if (share <= maxSpreadForHigh && metric.sampleCount >= minRunsForHigh) return 'high';
  return share <= maxSpreadForMedium ? 'medium' : 'low';
}
