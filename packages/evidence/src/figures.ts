import {
  type AggregatedMetrics,
  type Confidence,
  type Delta,
  type FingerprintField,
  type MetricId,
  type NoiseFloor,
  type Unit,
} from '@balise/schemas';
import {
  aggregateRuns,
  classifyDelta,
  computeNoiseFloor,
  fingerprintDifferences,
  fingerprintsMatch,
  getAggregatedMetric,
  gradeConfidence,
  isAuditable,
  MINIMUM_RUNS,
  NOT_REPRODUCIBLE,
} from '@balise/measure-core';
import type { Recorded, Register } from './register.js';
import type { Scenario, Session } from './session.js';

/** one measured quantity with everything it may not be shown without. */
export interface Figure {
  metricId: MetricId;
  unit: Unit;
  median: number;
  mad: number;
  min: number;
  max: number;
  runs: number;
  floor: NoiseFloor;
  /** null where the metric does not reproduce: five runs that agree say nothing about the next session. */
  confidence: Confidence | null;
}

export type Reading =
  | { status: 'measured'; aggregate: AggregatedMetrics; figures: Record<MetricId, Figure> }
  | { status: 'insufficient-runs'; runs: number; required: number }
  | { status: 'mixed-environments' };

export interface ReadSession extends Recorded<Session> {
  reading: Reading;
  /** made in the pinned container, in a known region. anything else is not audit evidence. */
  auditable: boolean;
}

export type MeasuredSession = ReadSession & { reading: Extract<Reading, { status: 'measured' }> };

/** every session of one scenario under one profile and one cache pass, oldest first. */
export interface Series {
  key: string;
  scenario: Scenario;
  sessions: ReadSession[];
}

export function seriesKey(scenario: Pick<Scenario, 'id' | 'profile' | 'pass'>): string {
  return `${scenario.id} ${scenario.profile} ${scenario.pass}`;
}

export const isMeasured = (session: ReadSession): session is MeasuredSession => session.reading.status === 'measured';

export function latestMeasured(series: Series): MeasuredSession | undefined {
  return series.sessions.filter(isMeasured).at(-1);
}

/**
 * reads every session against the ones recorded before it. the floor of a
 * session comes from earlier sessions made in the same environment, so a new
 * browser build starts a new history.
 */
export function readSeries(register: Pick<Register, 'sessions'>): Series[] {
  const byKey = new Map<string, Series>();
  for (const recorded of register.sessions) {
    const key = seriesKey(recorded.value.scenario);
    const series = byKey.get(key) ?? { key, scenario: recorded.value.scenario, sessions: [] };
    byKey.set(key, series);
    // the latest label and address win: they may be corrected, the id may not.
    series.scenario = recorded.value.scenario;
    series.sessions.push({
      ...recorded,
      reading: read(recorded.value, series.sessions),
      auditable: recorded.value.fingerprint !== null && isAuditable(recorded.value.fingerprint),
    });
  }
  return [...byKey.values()];
}

function read(session: Session, earlier: readonly ReadSession[]): Reading {
  const { fingerprint } = session;
  if (session.runs.length < MINIMUM_RUNS || fingerprint === null) {
    return { status: 'insufficient-runs', runs: session.runs.length, required: MINIMUM_RUNS };
  }
  if (!session.fingerprintStable) return { status: 'mixed-environments' };

  const history = earlier
    .filter(isMeasured)
    .filter((prior) => fingerprintsMatch(prior.value.fingerprint!, fingerprint))
    .map((prior) => prior.reading.aggregate);
  const { pass } = session.scenario;
  const aggregate = aggregateRuns(session.runs.map((run) => ({ pass, values: run.values })));

  const figures = Object.fromEntries(
    aggregate.metrics.map((metric): [MetricId, Figure] => {
      const floor = computeNoiseFloor(history, metric.metricId);
      return [
        metric.metricId,
        {
          metricId: metric.metricId,
          unit: metric.unit,
          median: metric.median,
          mad: metric.mad,
          min: metric.min,
          max: metric.max,
          runs: metric.sampleCount,
          floor,
          confidence: NOT_REPRODUCIBLE.includes(metric.metricId)
            ? null
            : gradeConfidence(metric, { fingerprintStable: true, noiseFloor: floor }),
        },
      ];
    }),
    // every run carries every metric, or aggregateRuns has already refused it.
  ) as Record<MetricId, Figure>;
  return { status: 'measured', aggregate, figures };
}

export type Comparison =
  | { status: 'compared'; deltas: Delta[] }
  | { status: 'different-scenarios' }
  | { status: 'different-environments'; fields: FingerprintField[] };

/**
 * what changed between two sessions, against the floor of the later one. a
 * metric that does not reproduce is compared and never judged.
 */
export function compareSessions(before: MeasuredSession, after: MeasuredSession): Comparison {
  if (seriesKey(before.value.scenario) !== seriesKey(after.value.scenario)) return { status: 'different-scenarios' };
  const fields = fingerprintDifferences(before.value.fingerprint!, after.value.fingerprint!);
  if (fields.length > 0) return { status: 'different-environments', fields };
  return {
    status: 'compared',
    deltas: after.reading.aggregate.metrics.map((metric): Delta => {
      const { floor, confidence } = after.reading.figures[metric.metricId];
      const delta = classifyDelta(getAggregatedMetric(before.reading.aggregate, metric.metricId)!, metric, floor);
      return confidence === null ? { ...delta, classification: 'indeterminate' } : delta;
    }),
  };
}
