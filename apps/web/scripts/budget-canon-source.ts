import type { AggregatedMetrics, BudgetOverride, MetricId, NoiseFloor } from '@balise/schemas';
import { carbonModels } from '@balise/carbon-models';
import {
  evaluateBudgets,
  readConfig,
  summariseCheck,
  type CheckProvenance,
  type ScenarioMeasurement,
} from '@balise/budgets';
import { ACCUEIL, ACTUALITES, ROUTE } from './capture-canon-source';
import { aggregateFrom, canonAggregate, canonMetric } from './measurement-canon-source';
import { ledgerEntry, REF, shortHash, verifyUrl } from '../src/fixtures/ledger-refs';
import { methodologyVersion, runMoment } from '../src/lib/register-view';

/**
 * the canon's budgets, as a real balise.yml evaluated by @balise/budgets against
 * the runs the other canons already publish.
 *
 * the route the comparison and attribution screens are about is not restated
 * here: its two aggregates are the ones the measurement canon published, from
 * the captures the attribution card was built from, so the budget table, the pr
 * check, the metric row and the attribution card cannot disagree about what the
 * run measured.
 */

export const CANON_CONFIG_SOURCE = `# balise.yml · sevre-et-loire.fr · pack rgesn-2024-v2
version: 1
service: portail-metropolitain
runs: 5
profiles: [mobile-4g]
reference_model: swd@4.0
# deltas below the computed noise floor are never failures
noise_floor: auto

budgets:
  - scope: /accueil
    bytes: { warn: 860KB, fail: 900KB }
  - scope: /demarches/*
    bytes: { warn: 1250KB, fail: 1300KB }
    requests: { fail: 90 }
  - scope: /actualites
    bytes: { warn: 860KB, fail: 900KB }
  - scope: journey:demande-acte
    bytes: { fail: 1400KB }
  - scope: service
    third_party_share: { fail: 30% }
    relative_to_baseline: { warn: +3% }

check:
  block_merge_on: fail
  annotate_files: true
`;

// ---------------------------------------------------------------------------
// the measurements
// ---------------------------------------------------------------------------

/**
 * the floors the budgets are read against, computed from history rather than
 * typed in. a budget that failed on a delta the floor would have absorbed is
 * the failure mode this removes.
 */
const FLOOR_METRICS: readonly MetricId[] = [
  'transferred_bytes',
  'request_count',
  'third_party_share_pct',
];

/**
 * a floor belongs to a scenario, so a budget on a scenario is read against
 * that scenario's own. every rule here used to be judged against the service
 * median's floor, which is the widest one the canon holds: a change on a page
 * whose runs sit within a few kilobytes of each other was measured against the
 * dispersion of a median taken across fourteen of them.
 */
function floors(aggregationId: string): NoiseFloor[] {
  return FLOOR_METRICS.map((metricId) => canonMetric(aggregationId, metricId).floor);
}

/** the scenario in the measurement canon each budget scope is measured by. */
const AGGREGATION: Record<string, string> = {
  [ACCUEIL]: 'accueil',
  [ROUTE]: 'baseline',
  [ACTUALITES]: 'actualites',
  'demande-acte': 'journey',
};

/**
 * every scope is now an aggregation the kernel produced from a capture.
 * `/accueil` and `/actualites` were three numbers each, typed here, and the
 * home page's were a second description of a page the public index already
 * held: 61 requests against 52, and 185 KB of third-party weight against 74.
 */
const MAIN: Record<string, AggregatedMetrics> = {
  [ACCUEIL]: canonAggregate('accueil'),
  [ROUTE]: canonAggregate('baseline'),
  [ACTUALITES]: canonAggregate('actualites'),
  'demande-acte': canonAggregate('journey'),
};

/**
 * what the pull request measured. it touched the route, so the route is the
 * only page the canon holds two aggregations of.
 *
 * the journey's pull-request side is still authored: a journey is measured, so
 * it should be an aggregation of the measurement canon like the other five,
 * and the register holds no run of it on the branch to date one from.
 */
const HEAD: Record<string, AggregatedMetrics> = {
  [ACCUEIL]: canonAggregate('accueil-pr'),
  [ROUTE]: canonAggregate('candidate'),
  'demande-acte': fromMeasured({ bytes: 1_442_000, requests: 100, thirdPartyBytes: 296_000, mad: 9_000 }),
};

interface Measured {
  bytes: number;
  requests: number;
  thirdPartyBytes: number;
  /** dispersion of the transferred figure, for the bands the screens draw. */
  mad: number;
}

/**
 * an aggregation built from runs, through the kernel's own aggregator. the
 * spread is twice the mad because the run offsets put the mad at half of it,
 * and the third-party share is divided out of each run rather than declared.
 */
function fromMeasured(measured: Measured): AggregatedMetrics {
  const share = measured.thirdPartyBytes / measured.bytes;
  return aggregateFrom(
    {
      transferred_bytes: { centre: measured.bytes, spread: measured.mad * 2 },
      request_count: { centre: measured.requests, spread: 2, integral: true },
      third_party_bytes: { centre: measured.thirdPartyBytes, spread: measured.mad * 2 * share },
    },
    'cold',
    5,
  );
}

function scenario(
  id: string,
  label: string,
  kind: 'route' | 'journey',
  head?: AggregatedMetrics,
): ScenarioMeasurement {
  return {
    id,
    kind,
    label,
    candidate: head ?? MAIN[id]!,
    baseline: head === undefined ? undefined : MAIN[id]!,
    floors: floors(AGGREGATION[id]!),
  };
}

/** the branch view: the latest measurement of main, with nothing to compare to. */
const BRANCH_SCENARIOS: ScenarioMeasurement[] = [
  scenario(ACCUEIL, ACCUEIL, 'route'),
  scenario(ROUTE, ROUTE, 'route'),
  scenario(ACTUALITES, ACTUALITES, 'route'),
  scenario('demande-acte', "journey: demande d'acte", 'journey'),
];

/** the pull request: the scenarios its changed routes cover, against main. */
const PR_SCENARIOS: ScenarioMeasurement[] = [
  scenario(ACCUEIL, ACCUEIL, 'route', HEAD[ACCUEIL]),
  scenario(ROUTE, ROUTE, 'route', HEAD[ROUTE]),
  scenario('demande-acte', "journey: demande d'acte", 'journey', HEAD['demande-acte']),
];

// ---------------------------------------------------------------------------
// the override, which is a ledger entry before it is anything else
// ---------------------------------------------------------------------------

const EXPIRES_AT = '2026-09-01T00:00:00.000Z';
const EVALUATED_AT = '2026-08-15T12:02:00.000Z';

function overrideFromLedger(): BudgetOverride {
  const entry = ledgerEntry(REF.override);
  const read = (key: string): string => {
    const value = entry.payload[key];
    if (typeof value !== 'string') {
      throw new Error(`the recorded override carries no ${key}`);
    }
    return value;
  };

  return {
    scope: { kind: 'route', pattern: read('route') },
    metricId: 'transferred_bytes',
    reason: read('reason'),
    by: read('authorisedBy'),
    recordedAt: entry.createdAt,
    expiresAt: EXPIRES_AT,
    requestedIn: read('pullRequest'),
    ledgerRef: entry.entryHash.slice(0, 8),
  };
}

// ---------------------------------------------------------------------------
// what the check says about itself
// ---------------------------------------------------------------------------

/**
 * the provenance every check comment carries. the ledger reference is a real
 * entry in the generated chain, and the verification url resolves to it, so
 * the footer of the comment is checkable rather than decorative.
 */
const PROVENANCE: CheckProvenance = {
  methodologyVersion: methodologyVersion(),
  // read off the package, so the comment cannot name a model that did not run.
  models: carbonModels.map((model) => `${model.id}@${model.version}`),
  runId: runMoment(REF.run).id,
  ledgerRef: shortHash(REF.run),
  verificationUrl: verifyUrl(REF.run),
  fingerprintMatched: true,
};

// ---------------------------------------------------------------------------

export function buildBudgetCanon() {
  const parsed = readConfig(CANON_CONFIG_SOURCE, 'en');
  if (parsed.status !== 'ok') {
    throw new Error(parsed.issues.map((issue) => `line ${issue.line}: ${issue.message}`).join('\n'));
  }

  const override = overrideFromLedger();
  const shared = { config: parsed.config, overrides: [override], evaluatedAt: EVALUATED_AT };

  const main = evaluateBudgets({ ...shared, scenarios: BRANCH_SCENARIOS });
  const pull = evaluateBudgets({ ...shared, scenarios: PR_SCENARIOS });

  return {
    source: CANON_CONFIG_SOURCE,
    config: parsed.config,
    override,
    main: { assessments: main, summary: summariseCheck(main, parsed.config.check) },
    pull: { assessments: pull, summary: summariseCheck(pull, parsed.config.check) },
    pullScenarios: PR_SCENARIOS,
    provenance: PROVENANCE,
  };
}
