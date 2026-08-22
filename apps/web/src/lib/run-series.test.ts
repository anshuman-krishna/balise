import { describe, expect, it } from 'vitest';
import { canon, observatoryFixture } from '../fixtures/canon';
import { budgetCanon } from '../fixtures/budget-canon';
import { measurementCanon } from '../fixtures/measurement-canon';
import { REF, ledgerEntry } from '../fixtures/ledger-refs';
import { catalogs, locales } from '@balise/i18n';
import { longDateFr } from './declaration-view';
import { corpusRows, corpusSweepDays, corpusSweptAt } from './corpus-view';
import { trendSpanDays } from './engagement-view';
import { aggregationAt, historySpan, metric, spanOf, trendPoints } from './measurement-view';
import { shortDate } from './register-view';
import {
  RUN_SERIES,
  cadenceOf,
  cycleInterval,
  latestRunOf,
  runAt,
  runInterval,
  scenarioOfRun,
} from './run-series';

const ROUTE = '/demarches/acte-naissance';

describe('the run series', () => {
  it('starts and ends where the register says measurement did', () => {
    expect(runAt(1).toISOString()).toBe(RUN_SERIES.firstAt);
    expect(runAt(RUN_SERIES.count).toISOString()).toBe(RUN_SERIES.lastAt);
  });

  it('is evenly spaced, so a span is arithmetic rather than a claim', () => {
    const gap = runAt(101).getTime() - runAt(100).getTime();
    expect(Math.abs(gap - runInterval())).toBeLessThanOrEqual(1);
    expect(cycleInterval()).toBe(runInterval() * RUN_SERIES.rotation.length);
  });

  it('refuses a run the register does not hold', () => {
    expect(() => runAt(0)).toThrow();
    expect(() => runAt(RUN_SERIES.count + 1)).toThrow();
  });
});

describe('the runs the product cites', () => {
  const cited = [REF.previousBaselineRun, REF.baselineRun, REF.run];

  // under the plain three-scenario rotation this replaces, #4612 was recorded
  // against /accueil and #4812 against the journey, while every screen showing
  // them says they measured the route.
  it('are all runs of the route the check gates', () => {
    for (const refId of cited) {
      const number = Number(refId.replace('run_', ''));
      expect(scenarioOfRun(number)).toBe(ROUTE);
      expect(ledgerEntry(refId).payload).toMatchObject({ scenario: ROUTE });
    }
  });

  // the register alternated mobile-4g and desktop-fibre by run parity, which
  // put #4790 and #4812 in different environments and made the comparison one
  // invariant 3 forbids.
  it('were measured on one profile, which is what makes them comparable', () => {
    const profiles = new Set(
      cited.map((refId) => (ledgerEntry(refId).payload as { profile: string }).profile),
    );
    expect([...profiles]).toEqual([RUN_SERIES.profile]);
  });

  // balise.yml declared two profiles beside a runner that used one, which is
  // the same claim from the customer's side of the boundary.
  it('agree with the profiles balise.yml asks for', () => {
    expect(budgetCanon.config.profiles).toEqual([RUN_SERIES.profile]);
  });

  it('are recorded at the moment the series puts them at', () => {
    for (const refId of cited) {
      const number = Number(refId.replace('run_', ''));
      expect(ledgerEntry(refId).createdAt).toBe(runAt(number).toISOString());
    }
  });
});

describe('an aggregation is a moment', () => {
  it('carries one, on every scenario the canon holds', () => {
    for (const aggregation of measurementCanon.aggregations) {
      expect(Number.isNaN(Date.parse(aggregation.at))).toBe(false);
    }
  });

  it('sits on the register entry for the run it is', () => {
    expect(aggregationAt('baseline').toISOString()).toBe(ledgerEntry(REF.baselineRun).createdAt);
    expect(aggregationAt('candidate').toISOString()).toBe(ledgerEntry(REF.run).createdAt);
  });

  it('follows its own history, oldest first, at the scenario cadence', () => {
    for (const scenario of measurementCanon.scenarios) {
      const aggregation = measurementCanon.aggregations.find(
        (entry) => entry.id === scenario.aggregationIds[0],
      )!;
      for (const entry of aggregation.metrics) {
        const history = entry.history ?? [];
        for (let index = 1; index < history.length; index += 1) {
          const gap = Date.parse(history[index]!.at) - Date.parse(history[index - 1]!.at);
          expect(Math.abs(gap - scenario.cadenceMs)).toBeLessThanOrEqual(1);
        }
        const last = history.at(-1);
        if (last !== undefined) {
          expect(Date.parse(last.at)).toBeLessThan(Date.parse(aggregation.at));
        }
      }
    }
  });

  it('measures the journey at the rate the runner comes back round to it', () => {
    const scenario = measurementCanon.scenarios.find((entry) => entry.id === 'journey-demande-acte')!;
    expect(scenario.cadenceMs).toBe(cadenceOf('journey:demande-acte'));
    expect(aggregationAt('journey').toISOString()).toBe(
      runAt(latestRunOf('journey:demande-acte')).toISOString(),
    );
  });

  // the free scan is a stranger's page measured on request. it is the one
  // measurement here that no chain records, and it has no history to date.
  it('leaves the free scan outside the series and says so by having no cadence', () => {
    const scan = measurementCanon.scenarios.find((entry) => entry.id === 'scan')!;
    expect(scan.historyCount).toBe(0);
    expect(scan.cadenceMs).toBe(0);
    expect(metric('scan', 'transferred_bytes').history).toBeUndefined();
  });
});

describe('the spans the screens print', () => {
  // the axis read `17 JUL` to `15 AUG`, a month, over fourteen aggregations
  // that carried no date at all.
  it('names both ends of the trend from the aggregations under them', () => {
    const points = trendPoints('journey', 'transferred_bytes', 14);
    const span = spanOf(points)!;
    expect(canon.trend.startLabel).toBe(shortDate(span.from));
    expect(canon.trend.endLabel).toBe(shortDate(span.to));
    expect(canon.trend.spanDays).toBe(span.days);
    expect(span.to.getTime()).toBe(aggregationAt('journey').getTime());
  });

  // the column header said `TENDANCE 90 J`. the history the tracker draws is
  // twenty-four aggregations of the service median, which is five days.
  it('states the tracker column over the history it draws', () => {
    const span = historySpan('service', 'transferred_bytes')!;
    expect(trendSpanDays()).toBe(span.days);
    expect(span.days).toBeGreaterThan(0);
  });

  it('compares the public index across the gap its two sweeps are apart', () => {
    expect(corpusSweepDays()).toBe(measurementCanon.corpusSweepDays);
    expect(observatoryFixture.sweepDays).toBe(corpusSweepDays());
  });

  // both headers carried their span as literal text, in both locales, which
  // is how a claim about a period survives every change to the period.
  it('leaves no span typed into a catalog', () => {
    for (const locale of locales) {
      expect(catalogs[locale].contract.headers.trend).toContain('{days}');
      expect(catalogs[locale].observatory.headers.trend).toContain('{days}');
      expect(catalogs[locale].observatory.footerTrend).toContain('{days}');
      expect(catalogs[locale].dashboard.trend.title).toContain('{days}');
      expect(catalogs[locale].fleet.summary.deadlines).toContain('{days}');
    }
  });

  it('dates the sweep from the corpus rather than from a string', () => {
    expect(observatoryFixture.measuredOn).toBe(longDateFr(corpusSweptAt()));
    for (const row of corpusRows()) {
      expect(aggregationAt(row.scenarioId).getTime()).toBe(corpusSweptAt().getTime());
    }
  });
});
