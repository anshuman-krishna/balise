import { describe, expect, it } from 'vitest';
import { formatMeasured } from '@balise/ui';
import { documentsFixture } from '../fixtures/canon';
import { overrideCard } from './budget-view';
import { metric } from './measurement-view';
import { thirdPartyWeight, vendorWeight, vendorWeights } from './third-party-view';

/**
 * the third party two documents narrate, and the rule that they narrate what
 * was measured.
 *
 * both stated the video player as "15 des 38 points mesurés". the 38 is the
 * service median's third-party share, a median taken across the service's
 * pages, and a median does not decompose into per-origin contributions. the 15
 * was not measured anywhere. the execution report separately gave the player's
 * weight as 340 KB, which is the number of kilobytes the news page runs past
 * its budget: a different quantity that happened to be nearby.
 */

describe('naming a third party on a page', () => {
  const video = vendorWeight('actualites', 'dailymotion');

  it('weighs every origin the vendor serves from, not just the one in the tag', () => {
    expect(video.origins.map((group) => group.origin)).toEqual([
      'https://player.dailymotion.com',
      'https://static.dmcdn.net',
    ]);
    expect(video.transferredBytes).toBe(302_000);
    expect(video.requestCount).toBe(6);
  });

  it('states the share against the page it was measured on', () => {
    const page = metric('actualites', 'transferred_bytes').median;
    expect(video.pageShare).toBeCloseTo(302_000 / page);
  });

  it('leaves an unnameable origin out rather than guessing at a vendor', () => {
    // the service runs its own matomo. it is third party by origin and the
    // vendor list cannot name a self-hosted install, so it is in the page's
    // third-party weight and in no vendor row.
    const named = vendorWeights('actualites');
    expect(named.map((entry) => entry.vendorId)).toEqual(['dailymotion', 'tarteaucitron']);
    const namedBytes = named.reduce((sum, entry) => sum + entry.transferredBytes, 0);
    expect(namedBytes).toBeLessThan(thirdPartyWeight('actualites').transferredBytes);
  });

  it('refuses to weigh a vendor the page never loaded', () => {
    expect(() => vendorWeight('actualites', 'youtube')).toThrow(/loaded nothing/);
  });
});

describe('the documents that narrate it', () => {
  const video = vendorWeight('actualites', 'dailymotion');
  const weight = formatMeasured(video.transferredBytes, 'bytes');

  it('states the weight the capture holds, in the annexe', () => {
    const body = documentsFixture.annexe.ecartsBody;
    expect(body).toContain(weight);
    expect(body).toContain(`${video.requestCount} requêtes`);
    // the page's own share, not the service median's.
    expect(body).toContain(`${metric('actualites', 'third_party_share_pct').median.toFixed(1).replace('.', ',')}%`);
    expect(body).not.toContain('15 points');
  });

  it('states a share of a stated basis, in the execution report', () => {
    const body = documentsFixture.rapport.calloutBody;
    expect(body).toContain(weight);
    expect(body).toContain(formatMeasured(thirdPartyWeight('actualites').transferredBytes, 'bytes'));
    expect(body).not.toContain('15 des 38');
  });

  // an overage and a vendor's weight are two measurements of one page. the
  // event used to print one number and call it both.
  it('keeps the budget overage and the player apart, in the period event', () => {
    const event = documentsFixture.rapport.events.find((entry) =>
      entry.parts.some((part) => part.text.includes('lecteur')),
    );
    const text = event!.parts.map((part) => part.text).join('');
    expect(text).toContain(overrideCard().past);
    expect(text).toContain(weight);
    expect(overrideCard().past).not.toBe(weight);
  });
});
