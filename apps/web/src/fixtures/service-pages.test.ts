import { describe, expect, it } from 'vitest';
import type { CapturedResource } from '@balise/schemas';
import {
  ACCUEIL_CAPTURE,
  ACTUALITES_CAPTURE,
  BASELINE_CAPTURE,
  CANDIDATE_CAPTURE,
} from '../../scripts/capture-canon-source';
import { budgetCanon } from './budget-canon';
import { corpusRow } from '../lib/corpus-view';
import { aggregation, metric } from '../lib/measurement-view';

/**
 * the audited service's four scenarios, and the rule that each of them is
 * measured once.
 *
 * two of the four had no capture: the budget engine judged `/accueil` and
 * `/actualites` from three numbers each, typed into the budget fixture. the
 * home page's were a second description of a page the public index already
 * held, and they disagreed with it about the request count and about the
 * third-party weight. every rule in the file was then read against the service
 * median's floor rather than the floor of the scenario it was about.
 */

/** the aggregations that publish an inventory, so a screen can render one. */
const SERVICE_PAGES = ['accueil', 'candidate', 'actualites'] as const;

/** every capture of the service, including the baseline the run detail does not show. */
const SERVICE_CAPTURES = [ACCUEIL_CAPTURE, BASELINE_CAPTURE, CANDIDATE_CAPTURE, ACTUALITES_CAPTURE];

function capturedResources(id: string): readonly CapturedResource[] {
  const capture = aggregation(id).capture;
  if (capture === undefined) throw new Error(`aggregation "${id}" publishes no capture`);
  return capture.resources;
}

describe('the pages of the audited service', () => {
  it('each publish the capture their figures reduce', () => {
    for (const id of SERVICE_PAGES) {
      const resources = capturedResources(id);
      const summed = resources.reduce((total, resource) => total + resource.transferredBytes, 0);
      expect(metric(id, 'transferred_bytes').median).toBe(summed);
      expect(metric(id, 'request_count').median).toBe(resources.length);
    }
  });

  // the same file served on the same day weighs the same on every page that
  // asks for it. the canon held matomo at 72 KB on the route and 12 KB on the
  // home page, and a video player at 176 KB on one page and 62 KB on another.
  it('serve one url at one weight', () => {
    const weights = new Map<string, number>();
    for (const capture of SERVICE_CAPTURES) {
      for (const resource of capture.resources) {
        const seen = weights.get(resource.url);
        if (seen === undefined) {
          weights.set(resource.url, resource.transferredBytes);
        } else {
          expect(`${resource.url} ${resource.transferredBytes}`).toBe(`${resource.url} ${seen}`);
        }
      }
    }
    // the tag stack really is shared, or the rule above proves nothing.
    const shared = [...weights.keys()].filter((url) => !url.startsWith('https://sevre-et-loire.fr'));
    expect(shared.length).toBeGreaterThan(2);
  });

  // the tenant monitors its home page and the public index sweeps the same
  // page. they read one capture, so they cannot report two pages.
  it('are one page whether the tenant or the index measured them', () => {
    const row = corpusRow('sevre-et-loire.fr');
    expect(row.measured.transferredBytes).toBe(metric('accueil', 'transferred_bytes').median);
    expect(row.measured.requestCount).toBe(metric('accueil', 'request_count').median);
  });
});

describe('a budget is read against its own scenario', () => {
  const assessments = [...budgetCanon.main.assessments, ...budgetCanon.pull.assessments];

  it('takes the floor from the scenario the rule is about, never the service median', () => {
    const serviceFloor = metric('service', 'transferred_bytes').floor;
    expect(serviceFloor.status).toBe('established');
    for (const assessment of assessments) {
      if (assessment.metricId !== 'transferred_bytes' || assessment.floor.status !== 'established') {
        continue;
      }
      const own = metric(aggregationOf(assessment.scenarioId), 'transferred_bytes').floor;
      expect(own.status).toBe('established');
      expect(assessment.floor.value).toBe(own.status === 'established' ? own.value : null);
    }
  });

  // four scenarios, four dispersions, four floors. every rule in the file used
  // to carry the same number.
  it('carries a different floor for pages that disperse differently', () => {
    const floors = new Set(
      assessments
        .filter((entry) => entry.metricId === 'transferred_bytes' && entry.floor.status === 'established')
        .map((entry) => (entry.floor.status === 'established' ? entry.floor.value : 0)),
    );
    expect(floors.size).toBeGreaterThan(1);
  });
});

/** the aggregation each budget scope is measured by. */
function aggregationOf(scenarioId: string): string {
  const found: Record<string, string> = {
    '/accueil': 'accueil',
    '/demarches/acte-naissance': 'baseline',
    '/actualites': 'actualites',
    'demande-acte': 'journey',
  };
  const id = found[scenarioId];
  if (id === undefined) throw new Error(`no aggregation measures ${scenarioId}`);
  return id;
}
