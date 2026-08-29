import { OrganizationId, type LedgerEntry, type LedgerEntryInput } from '@balise/schemas';
import { anchor, append, createMemoryStore, verify } from '@balise/ledger';
import { buildCarbonCanon } from './carbon-canon-source';
import { canonMetric } from './measurement-canon-source';
import { buildCriteriaCanon } from './criteria-canon-source';
import { CONTRACT, reportPeriod } from '../src/lib/contract-terms';
import { RUN_SERIES, runAt, scenarioOfRun } from '../src/lib/run-series';

/**
 * the canon's register, as an actual chain rather than a set of hashes typed
 * into a fixture. every entry the scenario refers to is here, in the order it
 * happened, and the runs it retains are here too, so the position a document
 * cites is the position the entry really has.
 *
 * deterministic by construction: fixed timestamps, fixed payloads. running
 * this twice produces byte-identical output, which is the same property the
 * document pipeline needs from its own renders.
 */

export const ORGANIZATION = OrganizationId.parse('org_atelier_sextant');

/**
 * the methodology version every run, every report and the register's own
 * narrative entry are measured under. it was typed independently at each of
 * those sites, four times in this file alone, and three more times in the
 * screens that read the register: nothing tied them to the one entry whose
 * whole purpose is to name the version in force.
 */
const METHODOLOGY_VERSION = 'v1.2';

// a declaration version is recorded on the day it is established, carrying the
// conformity the engine reads for that day's evidence. one source for the date,
// one for the count, and the editor's history reads them back from here.
const DECLARATION_ENTRIES = buildCriteriaCanon().versions.map((version) => ({
  at: version.establishedAt,
  input: {
    organizationId: ORGANIZATION,
    kind: 'declaration_version' as const,
    refId: `declaration_${version.tag}`,
    payload: {
      version: version.tag,
      packVersion: 'rgesn-2024-v2',
      conforme: version.conforme,
      applicable: version.applicable,
    },
  },
}));

// the estimate the register records is the one the models produced for the
// same page, read from the same build. a verification permalink that stated a
// different figure than the run detail would be worth nothing.
const CARBON = buildCarbonCanon();
const RUN_PAGE = (() => {
  // run #4812 is the candidate on /demarches/acte-naissance: the run the run
  // detail shows and the pull request check reports on. the register records
  // that run's own figures, not the service median's.
  const page = CARBON.pages.find((candidate) => candidate.id === 'candidate');
  if (page === undefined) throw new Error('the carbon canon holds no page for the retained run');
  return page;
})();

const RUN_COUNT = RUN_SERIES.count;

interface Planned {
  at: string;
  input: LedgerEntryInput;
}

/** every run's recorded moment, so a period can be counted rather than typed. */
const RUN_AT: readonly string[] = Array.from({ length: RUN_COUNT }, (_, index) =>
  runAt(index + 1).toISOString(),
);

/** the moment a run was recorded, by the number every surface calls it. */
function runRecordedAt(number: number): string {
  const at = RUN_AT[number - 1];
  if (at === undefined) throw new Error(`the register holds no run #${number}`);
  return at;
}

/**
 * a moment shortly after a run, for the entry a person wrote in response to
 * one.
 *
 * both re-baselines used to carry a date picked independently of the run they
 * point at: `main → #4790` was recorded on 3 august, and the register puts run
 * #4790 on 14 august. an entry citing a run that has not happened is a chain
 * that verifies and means nothing, which is the one failure this product
 * exists to make impossible.
 */
function afterRun(number: number, minutes: number): string {
  return new Date(Date.parse(runRecordedAt(number)) + minutes * 60_000).toISOString();
}

function runsBetween(from: Date, to: Date): number {
  const first = from.toISOString();
  const last = to.toISOString();
  return RUN_AT.filter((at) => at >= first && at <= last).length;
}

function runEntry(number: number): Planned {
  return {
    at: runRecordedAt(number),
    input: {
      organizationId: ORGANIZATION,
      kind: 'run',
      refId: `run_${number}`,
      payload: {
        runId: `#${number}`,
        // the scenario and the profile are the runner's, read from the series
        // rather than from the run's parity. the parity rule recorded #4612
        // against /accueil and #4812 against the journey, and put the two runs
        // the comparison holds on different throttle profiles.
        scenario: scenarioOfRun(number),
        profile: RUN_SERIES.profile,
        pass: 'cold',
        runs: 5,
        methodologyVersion: METHODOLOGY_VERSION,
      },
    },
  };
}

// the last run is the one every surface cites, so it carries the full record
// rather than the compact one the history uses.
function finalRunEntry(): Planned {
  return {
    at: runRecordedAt(RUN_COUNT),
    input: {
      organizationId: ORGANIZATION,
      kind: 'run',
      refId: `run_${RUN_COUNT}`,
      payload: {
        runId: `#${RUN_COUNT}`,
        scenario: scenarioOfRun(RUN_COUNT),
        profile: RUN_SERIES.profile,
        pass: 'cold',
        runs: 5,
        methodologyVersion: METHODOLOGY_VERSION,
        fingerprint: {
          browserBuild: '127.0.6533.88',
          imageDigest: 'sha256:4e91c2a7',
          throttleProfile: RUN_SERIES.profile,
          region: 'eu-west-par',
        },
        models: CARBON.assumptions.map((model) => `${model.id}@${model.version}`),
        metrics: {
          transferredBytes: canonMetric('candidate', 'transferred_bytes').median,
          transferredBytesMad: canonMetric('candidate', 'transferred_bytes').mad,
          requestCount: canonMetric('candidate', 'request_count').median,
          domNodeCount: canonMetric('candidate', 'dom_node_count').median,
          carbonPerVisitG: RUN_PAGE.band.reference,
          carbonBandLowG: RUN_PAGE.band.low,
          carbonBandHighG: RUN_PAGE.band.high,
        },
        confidence: canonMetric('candidate', 'transferred_bytes').confidence,
      },
    },
  };
}

/**
 * the execution reports the register holds, one per generation, each covering
 * what it could cover on the day it was established.
 *
 * the run count used to be typed into the payload, and the payload is hashed:
 * `runsInPeriod: 1284` was in the chain, on a register holding 4 812 runs with
 * real timestamps, and the number of them inside the period it named is not
 * 1 284. the report for the period that closed on 30 june was not here at all,
 * while the tracker reported two of them delivered.
 */
const REPORTS = [
  { quarter: 2, year: 2026, at: '2026-07-15T09:40:00.000Z' },
  { quarter: 3, year: 2026, at: '2026-08-15T15:20:08.000Z' },
] as const;

function isoDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function reportRefId(period: { year: number; quarter: number }): string {
  return `rapport_${CONTRACT.ref.toLowerCase().replace(/-/g, '_')}_t${period.quarter}_${period.year}`;
}

const REPORT_ENTRIES: readonly Planned[] = REPORTS.map((report) => {
  const generatedAt = new Date(report.at);
  const covered = reportPeriod({ year: report.year, quarter: report.quarter }, generatedAt);
  return {
    at: report.at,
    input: {
      organizationId: ORGANIZATION,
      kind: 'report_generated' as const,
      refId: reportRefId(covered.period),
      payload: {
        contract: CONTRACT.ref,
        quarter: `T${covered.period.quarter} ${covered.period.year}`,
        period: `${isoDay(covered.from)}/${isoDay(covered.to)}`,
        article: CONTRACT.article,
        runsInPeriod: runsBetween(covered.from, covered.to),
        methodologyVersion: METHODOLOGY_VERSION,
      },
    },
  };
});

const NARRATIVE: readonly Planned[] = [
  {
    at: '2026-03-01T00:00:00.000Z',
    input: {
      organizationId: ORGANIZATION,
      kind: 'methodology_version',
      refId: 'methodology_v1.2',
      payload: { version: METHODOLOGY_VERSION, url: 'balise.fr/methodologie' },
    },
  },
  // the three declaration versions, from the same place the editor's history
  // reads: a version's conformity count is the engine's verdict on the answers
  // that version could have held. the register used to carry `conforme: 28` on
  // version 1 while the engine, asked the same question, says 26.
  ...DECLARATION_ENTRIES,
  {
    at: '2026-07-08T11:05:00.000Z',
    input: {
      organizationId: ORGANIZATION,
      kind: 'budget_override',
      refId: 'override_pr_401',
      payload: {
        pullRequest: 'PR #401',
        route: '/actualites',
        // the justification is recorded verbatim and appears in the execution
        // report; that is the point of logging the escape hatch.
        reason:
          'Mandated by comms for the 14 July campaign, removal scheduled 01 Sep.',
        authorisedBy: 'm. carbonne',
      },
    },
  },
  {
    at: afterRun(4612, 47),
    input: {
      organizationId: ORGANIZATION,
      kind: 'rebaseline',
      refId: 'rebaseline_4612',
      payload: { branch: 'main', toRun: '#4612', reason: 'new hosting', author: 'm. carbonne' },
    },
  },
  {
    at: afterRun(4790, 36),
    input: {
      organizationId: ORGANIZATION,
      kind: 'rebaseline',
      refId: 'rebaseline_4790',
      payload: { branch: 'main', toRun: '#4790', reason: 'post-refonte', author: 'c. bellanger' },
    },
  },
  ...REPORT_ENTRIES,
];

/** the refIds every surface cites, so the generator knows what to write out. */
export const CITED_REF_IDS = [
  `run_${RUN_COUNT}`,
  // the two runs a branch was baselined to. the comparison names one of them
  // and both re-baseline rows name theirs, so the register has to carry the
  // moment each one was measured.
  'run_4790',
  'run_4612',
  ...REPORTS.map((report) => reportRefId({ year: report.year, quarter: report.quarter })),
  'declaration_v1',
  'declaration_v2',
  'declaration_v3',
  'override_pr_401',
  'rebaseline_4790',
  'rebaseline_4612',
  'methodology_v1.2',
] as const;

export interface CanonChain {
  entries: readonly LedgerEntry[];
  entryCount: number;
  merkleRoot: string;
  anchoredAt: string;
  verification: Awaited<ReturnType<typeof verify>>;
  /**
   * how many runs the register retains, and when the first and last of them
   * were recorded. the dashboard and the tender both state "continuous
   * measurement since X, N runs", and both used to state it from a fixture
   * beside the register that actually holds the runs.
   */
  runs: { count: number; firstAt: string; lastAt: string };
}

const ANCHORED_AT = '2026-08-15T04:00:00.000Z';

export async function buildCanonChain(): Promise<CanonChain> {
  const planned: Planned[] = [
    ...NARRATIVE,
    ...Array.from({ length: RUN_COUNT - 1 }, (_, index) => runEntry(index + 1)),
    finalRunEntry(),
  ];
  // stable sort by recorded time: the chain is the history, in order
  planned.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const store = createMemoryStore();
  const entries: LedgerEntry[] = [];
  for (const item of planned) {
    entries.push(await append(store, item.input, { now: () => new Date(item.at) }));
  }

  const root = await anchor(store, ORGANIZATION, { now: () => new Date(ANCHORED_AT) });

  const runs = entries.filter((entry) => entry.kind === 'run');
  if (runs.length === 0) throw new Error('a register with no run retains no measurement');

  return {
    entries,
    entryCount: entries.length,
    merkleRoot: root.root,
    anchoredAt: root.anchoredAt,
    verification: await verify(store, ORGANIZATION),
    runs: {
      count: runs.length,
      firstAt: runs[0]!.createdAt,
      lastAt: runs.at(-1)!.createdAt,
    },
  };
}
