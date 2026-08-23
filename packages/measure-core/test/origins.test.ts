import { describe, expect, it } from 'vitest';
import type { CapturedResource, RawCapture, ResourceType } from '@balise/schemas';
import { extractMetrics } from '../src/extract.js';
import { combineOrigins, summariseOrigins } from '../src/origins.js';

function res(url: string, resourceType: ResourceType, transferredBytes: number): CapturedResource {
  return {
    url,
    resourceType,
    transferredBytes,
    decodedBytes: null,
    unusedDecodedBytes: null,
    startMs: null,
    durationMs: null,
  };
}

function capture(resources: CapturedResource[]): RawCapture {
  return {
    serviceOrigin: 'https://sevre-et-loire.fr',
    pass: 'cold',
    resources,
    requestCount: resources.length,
    domNodeCountAtLoad: 1_940,
    domNodeCountAtNetworkIdle: 1_980,
    jsExecutionMs: 560,
  };
}

const PLAYER = 'https://player.dailymotion.com';
const THUMBS = 'https://static.dmcdn.net';

/** a page carrying a video, from two of the player's origins. */
const NEWS = capture([
  res('https://sevre-et-loire.fr/actualites', 'document', 28_000),
  res('https://sevre-et-loire.fr/assets/actualites-index.js', 'script', 122_000),
  res('https://sevre-et-loire.fr/assets/media/actualites-visuel-1.jpg', 'image', 186_000),
  res(`${PLAYER}/embed.js`, 'script', 176_000),
  res(`${PLAYER}/poster/x8k2p1.jpg`, 'image', 22_000),
  res(`${THUMBS}/thumbs/x8k2p1.jpg`, 'image', 26_000),
  res(`${THUMBS}/thumbs/x8k2p2.jpg`, 'image', 26_000),
  res('https://matomo.selo.fr/matomo.js', 'script', 72_000),
]);

describe('summariseOrigins', () => {
  const summary = summariseOrigins(NEWS);

  it('groups by origin, heaviest first', () => {
    expect(summary.origins.map((group) => group.origin)).toEqual([
      'https://sevre-et-loire.fr',
      'https://player.dailymotion.com',
      'https://matomo.selo.fr',
      'https://static.dmcdn.net',
    ]);
    expect(summary.origins[1]).toMatchObject({
      hostname: 'player.dailymotion.com',
      party: 'third',
      requestCount: 2,
      transferredBytes: 198_000,
    });
  });

  it('shares the page, so the origins sum to all of it', () => {
    const total = summary.origins.reduce((sum, group) => sum + group.transferredShare, 0);
    expect(total).toBeCloseTo(1);
    expect(summary.totalTransferredBytes).toBe(658_000);
  });

  // the metric and the breakdown that explains it are the same reduction over
  // the same capture, so a screen showing both cannot state two shares.
  it('agrees with the third-party metric extracted from the same capture', () => {
    const extracted = extractMetrics(NEWS).values.find(
      (metric) => metric.metricId === 'third_party_share_pct',
    );
    expect(summary.thirdPartyShare * 100).toBeCloseTo(extracted!.value);
    expect(summary.thirdPartyTransferredBytes).toBe(322_000);
    expect(summary.thirdPartyOriginCount).toBe(3);
  });

  it('counts an opaque origin rather than guessing at one', () => {
    const summary = summariseOrigins(
      capture([
        res('https://sevre-et-loire.fr/', 'document', 20_000),
        res('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'image', 400),
      ]),
    );
    expect(summary.opaqueCount).toBe(1);
    expect(summary.thirdPartyTransferredBytes).toBe(0);
    expect(summary.origins.map((group) => group.origin)).toEqual([
      'https://sevre-et-loire.fr',
      'opaque',
    ]);
  });

  it('holds an empty capture without dividing by nothing', () => {
    const summary = summariseOrigins(capture([]));
    expect(summary.origins).toEqual([]);
    expect(summary.thirdPartyShare).toBe(0);
  });
});

describe('combineOrigins', () => {
  const summary = summariseOrigins(NEWS);

  it('weighs a set of origins together and shares the whole page', () => {
    const video = combineOrigins(summary, [PLAYER, THUMBS]);
    expect(video.transferredBytes).toBe(250_000);
    expect(video.requestCount).toBe(4);
    expect(video.transferredShare).toBeCloseTo(250_000 / 658_000);
    expect(video.matched.map((group) => group.origin)).toEqual([PLAYER, THUMBS]);
  });

  // a vendor list names hosts a page may or may not have loaded. one it did
  // not load contributes nothing and is reported as absent, because "0 KB from
  // youtube" and "youtube was never contacted" are different statements.
  it('reports an origin the capture never talked to as absent', () => {
    const combined = combineOrigins(summary, [PLAYER, 'https://www.youtube.com']);
    expect(combined.absent).toEqual(['https://www.youtube.com']);
    expect(combined.transferredBytes).toBe(198_000);
  });

  it('counts an origin once however many times it is asked for', () => {
    const twice = combineOrigins(summary, [PLAYER, PLAYER]);
    expect(twice.transferredBytes).toBe(198_000);
    expect(twice.matched).toHaveLength(1);
  });
});
