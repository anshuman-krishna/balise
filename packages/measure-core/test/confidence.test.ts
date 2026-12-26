import { describe, expect, it } from 'vitest';
import type { AggregatedMetric, NoiseFloor } from '@balise/schemas';
import { gradeConfidence } from '../src/confidence.js';

const floor = (value: number): NoiseFloor => ({
  ...{ status: 'established', metricId: 'transferred_bytes', unit: 'bytes' },
  ...{ value, sampleCount: 20 },
});
const NO_FLOOR: NoiseFloor = { status: 'insufficient-history', metricId: 'transferred_bytes', sampleCount: 9, requiredCount: 10 };

/** a thousand kilobytes, and runs that lie this many apart. */
const metric = (spread: number, more: Partial<AggregatedMetric> = {}): AggregatedMetric => ({
  ...{ metricId: 'transferred_bytes', unit: 'bytes', median: 1_000_000, mad: 0 },
  ...{ min: 1_000_000, max: 1_000_000 + spread * 1_000, sampleCount: 5 },
  ...more,
});

const grade = (one: AggregatedMetric, noiseFloor: NoiseFloor | null, fingerprintStable = true) =>
  gradeConfidence(one, { fingerprintStable, noiseFloor });

describe('gradeConfidence', () => {
  it('says how far another session could lie: within 5% is high, within 15% medium', () => {
    expect(grade(metric(50), floor(0))).toBe('high');
    expect(grade(metric(51), floor(0))).toBe('medium');
    expect(grade(metric(150), floor(0))).toBe('medium');
    expect(grade(metric(151), floor(0))).toBe('low');
  });

  it('goes by the earlier sessions where they strayed further than this one', () => {
    expect(grade(metric(0), floor(50_000))).toBe('high');
    expect(grade(metric(0), floor(120_000))).toBe('medium');
    expect(grade(metric(0), floor(400_000))).toBe('low');
  });

  // runs that agree say nothing about another day. a page with a week of
  // history was once graded high while nobody could tell whether it had changed.
  it('is low without a floor, however well the runs agree', () => {
    expect(grade(metric(0), NO_FLOOR)).toBe('low');
    expect(grade(metric(0), null)).toBe('low');
  });

  it('is low when the environment moved between the runs', () => {
    expect(grade(metric(0), floor(0), false)).toBe('low');
  });

  it('takes three runs for any grade, and five for the best', () => {
    expect(grade(metric(0, { sampleCount: 2 }), floor(0))).toBe('low');
    expect(grade(metric(0, { sampleCount: 4 }), floor(0))).toBe('medium');
  });

  it('takes nothing for certain only while it never moves', () => {
    const nothing = { median: 0, min: 0, max: 0 };
    expect(grade(metric(0, nothing), floor(0))).toBe('high');
    expect(grade(metric(0, { ...nothing, max: 1 }), floor(0))).toBe('low');
  });
});
