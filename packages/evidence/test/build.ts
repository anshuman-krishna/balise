import type { OrganizationId, RawCapture, Sha256, ThrottleProfile, CachePass, LedgerEntry } from '@balise/schemas';
import { buildFingerprint } from '@balise/measure-core';
import { append, canonicalise, createMemoryStore, sha256, type LedgerStore } from '@balise/ledger';
import { buildSession, type MeasuredRuns, type Scenario } from '../src/session.js';

/** registers written by hand, for tests here and in the packages that read them. */

export const ORG = 'org_sextant' as OrganizationId;
const ORIGIN = 'https://sevre-et-loire.example';

export interface RunNumbers {
  bytes: number;
  requests?: number;
  nodes?: number;
  scriptMs?: number;
  thirdPartyBytes?: number;
}

export function captureOf(numbers: RunNumbers, pass: CachePass = 'cold'): RawCapture {
  const thirdParty = numbers.thirdPartyBytes ?? 0;
  const resource = (url: string, transferredBytes: number, resourceType: 'document' | 'script') => ({
    url,
    resourceType,
    transferredBytes,
    decodedBytes: transferredBytes,
    unusedDecodedBytes: null,
    startMs: 0,
    durationMs: 10,
  });
  return {
    serviceOrigin: ORIGIN,
    pass,
    resources: [
      resource(`${ORIGIN}/`, numbers.bytes - thirdParty, 'document'),
      ...(thirdParty > 0 ? [resource('https://tiers.example/tag.js', thirdParty, 'script')] : []),
    ],
    requestCount: numbers.requests ?? 40,
    domNodeCountAtLoad: numbers.nodes ?? 900,
    domNodeCountAtNetworkIdle: numbers.nodes ?? 900,
    jsExecutionMs: numbers.scriptMs ?? 120,
  };
}

export function scenarioOf(id: string, options: { profile?: ThrottleProfile; pass?: CachePass } = {}): Scenario {
  return {
    id,
    label: `/${id}`,
    route: `/${id}`,
    url: `${ORIGIN}/${id}`,
    profile: options.profile ?? 'mobile-4g',
    pass: options.pass ?? 'cold',
  };
}

/** five runs around a value, spread as real ones are: mostly close, one slow. */
export const around = (bytes: number, spread = 1_000): RunNumbers[] =>
  [0, 1, -1, 2, 5].map((step) => ({ bytes: bytes + step * spread }));

export class TestRegister {
  readonly store: LedgerStore;
  readonly captures = new Map<string, RawCapture>();
  readonly organization: OrganizationId;
  readonly #keep: ((capture: RawCapture) => Promise<Sha256>) | undefined;
  #clock: number;

  /** in memory, or in the register it is given. */
  constructor(
    into?: LedgerStore & { putCapture: (capture: unknown) => Promise<Sha256> },
    startsAt = '2026-08-01T06:00:00.000Z',
    organization = ORG,
  ) {
    this.store = into ?? createMemoryStore();
    this.organization = organization;
    this.#keep = into?.putCapture;
    this.#clock = Date.parse(startsAt);
  }

  now = () => new Date((this.#clock += 60_000));

  putCapture = async (capture: RawCapture): Promise<Sha256> => {
    const digest = sha256(canonicalise(capture));
    this.captures.set(digest, capture);
    await this.#keep?.(capture);
    return digest;
  };

  async measured(
    scenario: Scenario,
    runs: readonly RunNumbers[],
    options: {
      browserBuild?: string;
      /** the build the last run reports, when the environment moved under the session. */
      lastBuild?: string;
      imageDigest?: string;
      region?: string;
      failures?: MeasuredRuns['failures'];
      branch?: string;
      supersedes?: LedgerEntry['supersedes'];
    } = {},
  ): Promise<LedgerEntry> {
    const fingerprint = (browserBuild: string) =>
      buildFingerprint({
        browserBuild,
        throttleProfile: scenario.profile,
        ...(options.imageDigest === undefined ? {} : { imageDigest: options.imageDigest }),
        ...(options.region === undefined ? {} : { region: options.region }),
      });
    const build = options.browserBuild ?? '141.0.7390.37';
    const at = this.now().toISOString();
    const session = await buildSession({
      scenario,
      measured: {
        startedAt: at,
        finishedAt: at,
        requestedRuns: runs.length + (options.failures?.length ?? 0),
        runs: runs.map((numbers, index) => ({
          capture: captureOf(numbers, scenario.pass),
          fingerprint: fingerprint(index === runs.length - 1 ? (options.lastBuild ?? build) : build),
        })),
        failures: options.failures ?? [],
      },
      source: { tool: 'test', commit: null, branch: options.branch ?? null },
      putCapture: this.putCapture,
    });
    return this.record('run', scenario.id, session, options.supersedes);
  }

  async record(
    kind: LedgerEntry['kind'],
    refId: string,
    payload: Record<string, unknown>,
    supersedes?: LedgerEntry['supersedes'],
  ): Promise<LedgerEntry> {
    return append(
      this.store,
      { organizationId: this.organization, kind, refId, payload, ...(supersedes === undefined ? {} : { supersedes }) },
      { now: this.now },
    );
  }

  entries = () => this.store.read(this.organization);
}
