import { availableParallelism, cpus, platform } from 'node:os';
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
  NOISE_FLOOR_WINDOW,
  NOT_REPRODUCIBLE,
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

// what a floor is made of at most, and one more to serve as the baseline.
const SESSIONS = NOISE_FLOOR_WINDOW + 1;

// nothing is asserted about the others. one run can go either way for them, and a
// test that has to fail would be red by luck. ADR 0023 says how many runs it takes
// to get one off that list.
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

  afterAll(() => site?.close());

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

  it.each(REPRODUCIBLE)('gives %s the same verdict and the same grade every time', (metricId) => {
    expect(new Set(verdicts(metricId)), 'nothing changed').toEqual(new Set(['no-significant-change']));
    expect(new Set(grades(metricId)).size, 'one confidence grade').toBe(1);
  });

  it('says what it saw of every metric', async ({ annotate }) => {
    const machine = `${platform()}, ${cpus()[0]?.model.trim()}, ${availableParallelism()} threads`;
    const table = [`${SESSIONS} sessions of ${DEFAULT_RUNS} runs on ${machine}`, ...MetricId.options.map(summary)].join('\n');
    console.log(table);
    // on github the log is for people who are signed in, and a notice is for everybody.
    await annotate(table);
  });
});
