import { combineOrigins, summariseOrigins, type OriginGroup } from '@balise/measure-core';
import { identifyVendor } from '@balise/attribution';
import { capture } from './capture-view';

/**
 * what a named third party weighs on a page, and what share of that page it is.
 *
 * the third-party metric says how much of a page came from somewhere else. it
 * does not say which somewhere, so every surface that wanted to name one made
 * the figure up: the annexe and the execution report both stated that the video
 * player was "15 des 38 points mesurés", which is a decomposition of a median
 * taken across a service's pages, and a median has none. the report also gave
 * the player's weight as the number of kilobytes the page ran past its budget,
 * which is a different quantity that happened to be nearby.
 *
 * two packages meet here and neither could answer alone. `@balise/measure-core`
 * weighs origins and holds no vendor list. `@balise/attribution` maintains the
 * list that says two hostnames are one company. this file joins them and
 * computes nothing.
 */

export interface VendorWeight {
  vendorId: string;
  label: string;
  category: string;
  /** the origins on this page that resolve to the vendor, heaviest first. */
  origins: readonly OriginGroup[];
  requestCount: number;
  transferredBytes: number;
  /** exact share of the page's transferred bytes, 0 to 1. */
  pageShare: number;
}

/** every third party the page loaded that the vendor list can name, heaviest first. */
export function vendorWeights(aggregationId: string): VendorWeight[] {
  const summary = summariseOrigins(capture(aggregationId));
  const byVendor = new Map<string, { label: string; category: string; origins: string[] }>();

  for (const group of summary.origins) {
    if (group.party !== 'third') continue;
    const vendor = identifyVendor(group.hostname);
    if (vendor === null) continue;
    const entry = byVendor.get(vendor.id) ?? {
      label: vendor.label,
      category: vendor.category,
      origins: [],
    };
    entry.origins.push(group.origin);
    byVendor.set(vendor.id, entry);
  }

  return [...byVendor.entries()]
    .map(([vendorId, entry]) => {
      const combined = combineOrigins(summary, entry.origins);
      return {
        vendorId,
        label: entry.label,
        category: entry.category,
        origins: combined.matched,
        requestCount: combined.requestCount,
        transferredBytes: combined.transferredBytes,
        pageShare: combined.transferredShare,
      };
    })
    .sort((a, b) => b.transferredBytes - a.transferredBytes);
}

/**
 * one named vendor's weight on a page. it throws where the page did not load
 * the vendor at all, because a document narrating a third party that is not on
 * the page is the failure this replaces, not a state to render around.
 */
export function vendorWeight(aggregationId: string, vendorId: string): VendorWeight {
  const found = vendorWeights(aggregationId).find((entry) => entry.vendorId === vendorId);
  if (found === undefined) {
    throw new Error(`the capture of "${aggregationId}" loaded nothing from ${vendorId}`);
  }
  return found;
}

/** the page's whole third-party weight, for a sentence that sets a vendor against it. */
export function thirdPartyWeight(aggregationId: string): {
  transferredBytes: number;
  share: number;
  originCount: number;
} {
  const summary = summariseOrigins(capture(aggregationId));
  return {
    transferredBytes: summary.thirdPartyTransferredBytes,
    share: summary.thirdPartyShare,
    originCount: summary.thirdPartyOriginCount,
  };
}
