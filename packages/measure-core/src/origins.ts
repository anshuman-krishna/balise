import type { RawCapture } from '@balise/schemas';
import { isThirdParty, originOf, requireOrigin } from './origin.js';

/**
 * the capture's transferred bytes grouped by the origin that served them.
 *
 * the third-party metric answers how much of a page came from somewhere else.
 * it does not answer which somewhere, and every surface that wanted to say
 * which one had to make it up. the execution report stated that a video player
 * was "15 des 38 points mesurés" of a median taken across a service's pages,
 * which is a decomposition a median does not have, and the same report gave the
 * player's weight as the number of kilobytes the page ran past its budget.
 *
 * this package holds no vendor list and never will: naming the company behind
 * an origin is a maintained judgement and lives in `@balise/attribution`. what
 * is measured here is the origin and its bytes.
 */

export type Party = 'first' | 'third';

export interface OriginGroup {
  /** the serialized origin, as the browser resolved it. */
  origin: string;
  /** the host, for a surface that prints one and for a vendor lookup. */
  hostname: string;
  party: Party;
  requestCount: number;
  transferredBytes: number;
  /** exact share of the capture's transferred bytes. rounded at the edge only. */
  transferredShare: number;
}

export interface OriginSummary {
  /** heaviest first, ties broken by origin so the order is stable. */
  origins: readonly OriginGroup[];
  totalTransferredBytes: number;
  thirdPartyTransferredBytes: number;
  /** exact share, 0 to 1. */
  thirdPartyShare: number;
  /** distinct origins that are not the service's. */
  thirdPartyOriginCount: number;
  /**
   * resources whose url carries no network origin of its own (data:, blob:,
   * unparsable). they are counted first party, as `isThirdParty` counts them,
   * and reported so a reader can see the group exists.
   */
  opaqueCount: number;
}

/** the origin an opaque or unparsable url is folded into. */
const OPAQUE = 'opaque';

export function summariseOrigins(capture: RawCapture): OriginSummary {
  const serviceOrigin = requireOrigin(capture.serviceOrigin);
  const byOrigin = new Map<string, OriginGroup>();

  let totalTransferredBytes = 0;
  let thirdPartyTransferredBytes = 0;
  let opaqueCount = 0;

  for (const resource of capture.resources) {
    const resolved = originOf(resource.url);
    const opaque = resolved === null || resolved === 'null';
    if (opaque) opaqueCount += 1;

    const origin = opaque ? OPAQUE : resolved;
    const group = byOrigin.get(origin) ?? {
      origin,
      hostname: opaque ? OPAQUE : hostnameOf(resource.url),
      party: isThirdParty(resource.url, serviceOrigin) ? 'third' : 'first',
      requestCount: 0,
      transferredBytes: 0,
      transferredShare: 0,
    };
    group.requestCount += 1;
    group.transferredBytes += resource.transferredBytes;
    byOrigin.set(origin, group);

    totalTransferredBytes += resource.transferredBytes;
    if (group.party === 'third') thirdPartyTransferredBytes += resource.transferredBytes;
  }

  const origins = [...byOrigin.values()].sort(
    (a, b) => b.transferredBytes - a.transferredBytes || a.origin.localeCompare(b.origin),
  );
  for (const group of origins) {
    group.transferredShare = share(group.transferredBytes, totalTransferredBytes);
  }

  return {
    origins,
    totalTransferredBytes,
    thirdPartyTransferredBytes,
    thirdPartyShare: share(thirdPartyTransferredBytes, totalTransferredBytes),
    thirdPartyOriginCount: origins.filter((group) => group.party === 'third').length,
    opaqueCount,
  };
}

/**
 * what a named set of origins weighs together, and what share of the page that
 * is. the caller says which origins, because deciding that two hostnames are
 * one vendor is a maintained judgement this package does not hold.
 *
 * an origin the capture never talked to contributes nothing rather than
 * failing: a vendor list names hosts a page may or may not have loaded, and a
 * page that did not load one is the ordinary case.
 */
export interface OriginCombination {
  /** the origins asked for that the capture holds, heaviest first. */
  matched: readonly OriginGroup[];
  /** the origins asked for that the capture does not hold. */
  absent: readonly string[];
  requestCount: number;
  transferredBytes: number;
  transferredShare: number;
}

export function combineOrigins(
  summary: OriginSummary,
  origins: readonly string[],
): OriginCombination {
  const wanted = new Set(origins);
  const matched = summary.origins.filter((group) => wanted.has(group.origin));
  const found = new Set(matched.map((group) => group.origin));
  const transferredBytes = matched.reduce((sum, group) => sum + group.transferredBytes, 0);
  return {
    matched,
    absent: [...wanted].filter((origin) => !found.has(origin)).sort(),
    requestCount: matched.reduce((sum, group) => sum + group.requestCount, 0),
    transferredBytes,
    transferredShare: share(transferredBytes, summary.totalTransferredBytes),
  };
}

function hostnameOf(url: string): string {
  return new URL(url).hostname;
}

function share(part: number, total: number): number {
  return total === 0 ? 0 : part / total;
}
