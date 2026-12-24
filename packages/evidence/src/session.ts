import { z } from 'zod';
import {
  CachePass,
  EnvironmentFingerprint,
  MetricValue,
  Sha256,
  ThrottleProfile,
  type RawCapture,
} from '@balise/schemas';
import { extractMetrics, fingerprintsMatch } from '@balise/measure-core';
import { METHODOLOGY_VERSION } from './methodology.js';

export const Scenario = z.strictObject({
  /** what history hangs on. an address may change, an id may not. */
  id: z.string().min(1),
  label: z.string().min(1),
  /** the path a route budget matches. */
  route: z.string().startsWith('/'),
  url: z.string().min(1),
  profile: ThrottleProfile,
  pass: CachePass,
});
export type Scenario = z.infer<typeof Scenario>;

export const SessionSource = z.strictObject({
  tool: z.string().min(1),
  commit: z.string().min(1).nullable(),
  branch: z.string().min(1).nullable(),
});
export type SessionSource = z.infer<typeof SessionSource>;

/**
 * one scenario, measured several times in a row. it holds what each run
 * measured and the digest of the capture it came from. medians, floors and
 * grades are not in it: they are recomputed by whoever reads it.
 */
export const Session = z.strictObject({
  format: z.literal('balise-session/1'),
  methodology: z.string().min(1),
  scenario: Scenario,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  requestedRuns: z.number().int().positive(),
  /** null only when every run failed. */
  fingerprint: EnvironmentFingerprint.nullable(),
  /** false when the environment changed between two runs of the session. */
  fingerprintStable: z.boolean(),
  runs: z.array(z.strictObject({ capture: Sha256, values: z.array(MetricValue).min(1) })),
  failures: z.array(z.strictObject({ run: z.number().int().positive(), message: z.string() })),
  source: SessionSource,
});
export type Session = z.infer<typeof Session>;

export interface MeasuredRuns {
  startedAt: string;
  finishedAt: string;
  requestedRuns: number;
  runs: readonly { capture: RawCapture; fingerprint: EnvironmentFingerprint }[];
  failures: readonly { run: number; message: string }[];
}

/** turns what the runner measured into what gets recorded, storing each capture on the way. */
export async function buildSession(input: {
  scenario: Scenario;
  measured: MeasuredRuns;
  source: SessionSource;
  putCapture: (capture: RawCapture) => Promise<Sha256>;
}): Promise<Session> {
  const { scenario, measured, source, putCapture } = input;
  const fingerprint = measured.runs[0]?.fingerprint ?? null;
  const runs: Session['runs'] = [];
  for (const { capture } of measured.runs) {
    runs.push({ capture: await putCapture(capture), values: extractMetrics(capture).values });
  }
  return Session.parse({
    format: 'balise-session/1',
    methodology: METHODOLOGY_VERSION,
    scenario,
    startedAt: measured.startedAt,
    finishedAt: measured.finishedAt,
    requestedRuns: measured.requestedRuns,
    fingerprint,
    fingerprintStable:
      fingerprint !== null && measured.runs.every((run) => fingerprintsMatch(fingerprint, run.fingerprint)),
    runs,
    failures: measured.failures,
    source,
  });
}
