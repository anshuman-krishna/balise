import { describe, expect, it } from 'vitest';
import type { AggregatedMetrics } from '@balise/schemas';
import { classifyDelta } from '../src/classify-delta.js';
import { computeNoiseFloor, NOISE_FLOOR_MIN_HISTORY, NOISE_FLOOR_WINDOW } from '../src/noise-floor.js';

/** a session whose runs lie this far apart. their deviation from the median is nothing, whatever the spread. */
const session = (spread: number, median = 1_258_000): AggregatedMetrics => ({
  pass: 'cold',
  sampleCount: 5,
  metrics: [
    { metricId: 'transferred_bytes', unit: 'bytes', median, mad: 0, min: median, max: median + spread, sampleCount: 5 },
  ],
});
const sessions = (count: number, spread: number) => Array.from({ length: count }, () => session(spread));
const floorOf = (history: AggregatedMetrics[]) => computeNoiseFloor(history, 'transferred_bytes');

describe('computeNoiseFloor', () => {
  it('is not established below the minimum history', () => {
    expect(floorOf(sessions(NOISE_FLOOR_MIN_HISTORY - 1, 6_000))).toEqual({
      ...{ status: 'insufficient-history', metricId: 'transferred_bytes' },
      ...{ sampleCount: NOISE_FLOOR_MIN_HISTORY - 1, requiredCount: NOISE_FLOOR_MIN_HISTORY },
    });
  });

  it('is the spread that three sessions in four stay within', () => {
    const history = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((thousand) => session(thousand * 1_000));
    expect(floorOf(history)).toEqual({
      ...{ status: 'established', metricId: 'transferred_bytes', unit: 'bytes' },
      ...{ value: 9_000, sampleCount: 12 },
    });
  });

  it('sees what fewer than half of the runs do', () => {
    // one visitor in four gets a video. the median, and any deviation from it, never notice.
    const history = [...sessions(4, 0), ...sessions(8, 300_000)];
    expect(floorOf(history)).toMatchObject({ value: 300_000 });
  });

  it('is not moved by a bad day', () => {
    expect(floorOf([...sessions(18, 6_000), ...sessions(2, 500_000)])).toMatchObject({ value: 6_000 });
  });

  it('forgets how noisy a page was before its last sessions', () => {
    const calm = sessions(NOISE_FLOOR_WINDOW, 1_000);
    expect(floorOf([...sessions(100, 90_000), ...calm])).toMatchObject({ value: 1_000, sampleCount: NOISE_FLOOR_WINDOW });
  });

  it('ignores sessions that lack the metric', () => {
    const missing: AggregatedMetrics = { pass: 'cold', sampleCount: 5, metrics: [] };
    expect(floorOf([...sessions(7, 6_000), missing])).toMatchObject({ status: 'insufficient-history', sampleCount: 7 });
  });

  // a page that is served the same every time has nothing that could hide a
  // change, so one byte is one. there is no minimum: ADR 0019.
  it('is zero for a page that is the same every time, and one byte is a change on it', () => {
    const floor = floorOf(sessions(NOISE_FLOOR_MIN_HISTORY, 0));
    expect(floor).toMatchObject({ value: 0 });
    const [before, after] = [session(0), session(0, 1_258_001)].map(({ metrics }) => metrics[0]!);
    expect(classifyDelta(before!, after!, floor).classification).toBe('regression');
  });
});
