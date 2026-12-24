import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MetricId, type AggregatedMetrics, type DeltaClassification, type EnvironmentFingerprint } from '@balise/schemas';
import {
  aggregateRuns,
  classifyDelta,
  computeNoiseFloor,
  extractMetrics,
  fingerprintsMatch,
  getAggregatedMetric,
  gradeConfidence,
  median,
} from '@balise/measure-core';
import { measure } from '../src/measure.js';
import { DEFAULT_RUNS } from '../src/policy.js';
import { browserInstalled } from '../test/browser.js';
import { startFixtureSite, type FixtureSite } from '../test/fixture-site.js';

/**
 * the exit test of METHODOLOGY.md section 11: a service nobody changed gets
 * the same verdicts every time it is measured. not the same numbers, which a
 * real browser cannot give.
 *
 * when it fails, the cause is found or the failure is written down there. the
 * assertions are not loosened.
 */

// twenty aggregations establish the floor, and one more serves as the baseline.
const SESSIONS = 21;

/**
 * script time does not pass, and section 11 says by how much. its floor comes
 * from the provisional factor (open decisions 1 and 12), so the tests below
 * expect the failure: they turn red the day the floor holds.
 */
const NOT_REPRODUCIBLE: readonly MetricId[] = ['js_execution_ms'];
const REPRODUCIBLE = MetricId.options.filter((metricId) => !NOT_REPRODUCIBLE.includes(metricId));

const installed = await browserInstalled();

describe.skipIf(!installed)('reproducibility', () => {
  let site: FixtureSite;
  const sessions: AggregatedMetrics[] = [];
  const fingerprints: EnvironmentFingerprint[] = [];

  beforeAll(async () => {
    site = await startFixtureSite();
    for (let session = 0; session < SESSIONS; session += 1) {
      const result = await measure({ url: `${site.origin}/work`, profile: 'desktop-fibre', pass: 'cold' });
      if (result.failures.length > 0) throw new Error(`session ${session}: ${JSON.stringify(result.failures)}`);
      sessions.push(aggregateRuns(result.runs.map((run) => extractMetrics(run.capture))));
      fingerprints.push(...result.runs.map((run) => run.fingerprint));
    }
  });

  afterAll(async () => {
    await site?.close();
    console.log(`${SESSIONS} sessions of ${DEFAULT_RUNS} runs\n${MetricId.options.map(summary).join('\n')}`);
  });

  const aggregates = (metricId: MetricId) => sessions.map((session) => getAggregatedMetric(session, metricId)!);

  /** every later session against the first, by the one function that decides. */
  const verdicts = (metricId: MetricId): DeltaClassification[] => {
    const floor = computeNoiseFloor(sessions, metricId);
    const [baseline, ...candidates] = aggregates(metricId);
    return candidates.map((candidate) => classifyDelta(baseline!, candidate, floor).classification);
  };

  const grades = (metricId: MetricId) => {
    const noiseFloor = computeNoiseFloor(sessions, metricId);
    return aggregates(metricId).map((metric) => gradeConfidence(metric, { fingerprintStable: true, noiseFloor }));
  };

  function summary(metricId: MetricId): string {
    const count = (values: readonly string[]) =>
      [...new Set(values)].map((value) => `${value} ${values.filter((other) => other === value).length}`).join(', ');
    const medians = aggregates(metricId).map((metric) => metric.median);
    const floor = computeNoiseFloor(sessions, metricId);
    return [
      metricId.padEnd(22),
      `medians ${Math.min(...medians).toFixed(2)} to ${Math.max(...medians).toFixed(2)}, middle ${median(medians).toFixed(2)}`,
      `floor ${floor.status === 'established' ? floor.value.toFixed(2) : 'none'}`,
      count(verdicts(metricId)),
      `confidence ${count(grades(metricId))}`,
    ].join(' | ');
  }

  it('holds one fingerprint across every run', () => {
    expect(fingerprints.every((fingerprint) => fingerprintsMatch(fingerprints[0]!, fingerprint))).toBe(true);
  });

  // a metric stuck at zero is perfectly reproducible. script time was, until
  // someone looked.
  it.each(MetricId.options)('measured something for %s', (metricId) => {
    expect(Math.min(...aggregates(metricId).map((metric) => metric.median))).toBeGreaterThan(0);
  });

  it.each(MetricId.options)('establishes a noise floor for %s', (metricId) => {
    expect(computeNoiseFloor(sessions, metricId).status).toBe('established');
  });

  const sameEveryTime = (metricId: MetricId) => {
    expect(new Set(verdicts(metricId)), 'nothing changed').toEqual(new Set(['no-significant-change']));
    expect(new Set(grades(metricId)).size, 'one confidence grade').toBe(1);
  };

  it.each(REPRODUCIBLE)('gives %s the same verdict and the same grade every time', sameEveryTime);
  it.fails.each(NOT_REPRODUCIBLE)('does not yet give %s the same verdict every time', sameEveryTime);
});
