import type { GridIntensity } from '@balise/schemas';
import { fill, fillCount } from '@balise/i18n';
import type { CarbonEstimate, Figure, MeasuredSession, Scenario } from '@balise/evidence';
import type { Session } from './io.js';
import { grams, measured, METRIC_ORDER, table } from './print.js';

export function scenarioTitle({ t }: Session, scenario: Scenario): string {
  return `${scenario.label} · ${scenario.profile} · ${t.cli.figures.pass[scenario.pass]}`;
}

export function floorText({ t, locale }: Session, figure: Figure): string {
  return figure.floor.status === 'established'
    ? fill(t.cli.figures.floor, { value: measured(figure.floor.value, figure.unit, locale) })
    : fillCount(locale, t.cli.figures.noFloor, figure.floor.sampleCount, { required: figure.floor.requiredCount });
}

export function figuresTable(session: Session, measuredSession: MeasuredSession): string {
  const { t, locale } = session;
  return table(
    METRIC_ORDER.map((metricId) => {
      const figure = measuredSession.reading.figures[metricId];
      return [
        t.metrics[metricId],
        measured(figure.median, figure.unit, locale),
        `± ${measured(figure.mad, figure.unit, locale)}`,
        figure.confidence === null ? '' : t.cli.figures.confidence[figure.confidence],
        figure.confidence === null ? t.cli.figures.notReproducible : floorText(session, figure),
      ];
    }),
    ' >>',
  );
}

export function estimateText(session: Session, estimate: CarbonEstimate, grid: GridIntensity, hosted: boolean): string {
  const { t, locale } = session;
  const strings = t.cli.figures;
  return table([
    [
      strings.estimate,
      fill(strings.estimateLine, {
        low: grams(estimate.low, locale),
        high: grams(estimate.high, locale),
        model: `${estimate.reference.id} ${estimate.reference.specVersion}`,
        value: grams(estimate.reference.gCO2e, locale),
      }),
    ],
    [
      '',
      fill(strings.estimateBasis, {
        grid: grid.gCO2ePerKwh,
        zone: grid.zone,
        source: grid.source === 'declared-default' ? strings.gridDefault : strings.gridMeasured,
        hosting: hosted ? strings.hostingChecked : strings.hostingUnchecked,
      }),
    ],
  ]);
}
