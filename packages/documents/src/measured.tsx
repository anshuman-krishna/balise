import { MetricId } from '@balise/schemas';
import { summariseResources } from '@balise/measure-core';
import { decidingThreshold } from '@balise/budgets';
import { medianRunOf, partialAnswers, type CarbonEstimate, type Figure, type MeasuredSession } from '@balise/evidence';
import { fill } from '@balise/i18n';
import type { RawCapture } from '@balise/schemas';
import { capturesOf, estimateOf, gridOf, type Contents, type LimitReading, type Page } from './contents.js';
import { Estimate, Runs } from './drawings.js';
import { Measured, Section, Table, type Drawn } from './parts.js';
import type { Words } from './words.js';

/** a page by its label, with its profile and cache where balise.yml names several. */
export function pageName(page: Page, { config }: Contents, { t }: Words): string {
  const single = config.profiles.length * config.passes.length === 1;
  return single ? page.label : `${page.label} (${page.profile}, ${t.passes[page.pass]})`;
}

/** where the electricity and the hosting of an estimate come from. */
export function estimateBasis(contents: Contents, { t, day, number }: Words): string {
  const { dossier } = contents;
  const { supplier, hosting } = dossier;
  const grid = gridOf(contents);
  return fill(t.estimate.basis, {
    grid: number(grid.gCO2ePerKwh, Number.isInteger(grid.gCO2ePerKwh) ? 0 : 1),
    zone: grid.zone,
    source:
      dossier.grid === undefined
        ? t.estimate.defaultGrid
        : fill(t.estimate.declaredGrid, { supplier, source: dossier.grid.source }),
    hosting:
      hosting?.renewable === true
        ? fill(t.estimate.hosted, {
            ...{ provider: hosting.provider, supplier, source: hosting.source! },
            date: day(hosting.checked_on!),
          })
        : t.estimate.unhosted,
  });
}

function EstimateFigure({ contents, words, session }: Drawn & { session: MeasuredSession }) {
  const { t, grams, number } = words;
  const estimate: CarbonEstimate = estimateOf(contents, session);
  const { low, high, reference, noise, aside } = estimate;
  const moved = noise === null ? null : { low: grams(noise.low), high: grams(noise.high) };
  return (
    <div className="drawn">
      <Estimate estimate={estimate} session={session} words={words} />
      <p className="note">
        {fill(t.estimate.caption, {
          low: grams(low),
          high: grams(high),
          reference: `${reference.id}@${reference.specVersion}`,
          value: grams(reference.gCO2e),
        })}{' '}
        {moved === null
          ? t.estimate.noNoise
          : moved.low === moved.high
            ? t.estimate.noiseRounded
            : fill(t.estimate.noise, moved)}{' '}
        {aside
          .map((model) =>
            fill(t.estimate.aside, {
              model: `${model.id}@${model.specVersion}`,
              score: number(model.score!),
              grade: model.grade!,
            }),
          )
          .join(' ')}
      </p>
    </div>
  );
}

const confidenceClass = { high: 'met', medium: undefined, low: 'uncertain' } as const;

function figureRow(figure: Figure, limit: number | undefined, words: Words) {
  const { t, value, metric } = words;
  const { metricId, unit, floor, confidence } = figure;
  return {
    key: metricId,
    cells: [
      metric(metricId),
      <Measured figure={figure} words={words} />,
      <span className="nowrap">{fill(t.measured.range, { min: value(figure.min, unit), max: value(figure.max, unit) })}</span>,
      confidence !== null && floor.status === 'established' ? (
        <span className="nowrap">{value(floor.value, unit)}</span>
      ) : (
        t.measured.noFloor
      ),
      confidence === null ? (
        <span className="uncertain">{t.limits.reasons['not-reproducible']}</span>
      ) : (
        <span className={confidenceClass[confidence]}>{t.confidence[confidence]}</span>
      ),
      limit === undefined ? null : <span className="nowrap">{value(limit, unit)}</span>,
      <Runs figure={figure} limit={limit} />,
    ],
  };
}

function composition(capture: RawCapture, { t, percent }: Words): string {
  return summariseResources(capture)
    .groups.filter((group) => group.transferredBytes > 0)
    .map((group) => `${t.measured.types[group.resourceType]} ${percent(group.transferredShare)}`)
    .join(', ');
}

function MeasuredPage({ contents, words, page, limits }: Drawn & { page: Page; limits: readonly LimitReading[] }) {
  const { t, moment, count } = words;
  const heading = (
    <h3>
      {page.label}{' '}
      <span className="mono soft">
        {page.profile}, {t.passes[page.pass]}
      </span>
    </h3>
  );
  const session = page.current;
  if (session === null) {
    return (
      <article className="whole">
        {heading}
        <p>{t.measured.nothing}</p>
      </article>
    );
  }

  const { headers } = t.measured;
  const captures = capturesOf(contents, session);
  const { cutShort, unsized } = partialAnswers(captures);
  const median = medianRunOf(session);
  const { runs, failures } = session.value;
  const { floor } = session.reading.figures.transferred_bytes;
  const about = [
    count(t.measured.session, runs.length, { date: moment(session.at), sequence: session.sequence }),
    ...(failures.length > 0 ? [count(t.measured.failed, failures.length)] : []),
    ...(session.auditable ? [] : [t.measured.unpinned]),
    ...(floor.status === 'established' ? [] : [count(t.measured.history, floor.sampleCount, { required: floor.requiredCount })]),
  ];
  /** the strictest limit that covers this page, when several do. */
  const limitOn = (metricId: MetricId): number | undefined => {
    const values = limits
      .filter((limit) => limit.page === page && limit.assessment.metricId === metricId)
      .map(({ assessment }) => decidingThreshold(assessment.rule)!.value);
    return values.length === 0 ? undefined : Math.min(...values);
  };
  return (
    <article className="whole">
      {heading}
      <p className="mono soft">{about.join(', ')}</p>
      <EstimateFigure contents={contents} words={words} session={session} />
      <Table
        label={`${t.measured.title}, ${pageName(page, contents, words)}`}
        columns={[
          { head: headers.metric },
          { head: headers.median, figure: true },
          { head: headers.range, figure: true },
          { head: headers.floor, figure: true },
          { head: headers.confidence },
          { head: headers.limit, figure: true },
          { head: headers.drawing, width: '31mm' },
        ]}
        rows={MetricId.options.map((id) => figureRow(session.reading.figures[id], limitOn(id), words))}
      />
      {median === null ? null : (
        <p className="note">
          {fill(t.measured.composition, { parts: composition(contents.evidence.captures[median] as RawCapture, words) })}
        </p>
      )}
      {cutShort.length === 0 ? null : (
        <p className="note uncertain">{count(t.measured.cutShort, cutShort.length, { names: cutShort.join(', ') })}</p>
      )}
      {unsized.length === 0 ? null : (
        <p className="note uncertain">{count(t.measured.unsized, unsized.length, { names: unsized.join(', ') })}</p>
      )}
    </article>
  );
}

export function MeasuredPages({ contents, words, limits }: Drawn & { limits: readonly LimitReading[] }) {
  const { t } = words;
  return (
    <Section title={t.measured.title}>
      <p>{t.measured.lede}</p>
      <p className="note">{t.measured.legend}</p>
      <p className="note">{estimateBasis(contents, words)}</p>
      {contents.pages.map((page) => (
        <MeasuredPage key={`${page.id} ${page.profile} ${page.pass}`} {...{ contents, words, page, limits }} />
      ))}
    </Section>
  );
}
