import { BAND_COLORS, envelopePolygon, medianDashArray, ToleranceBand, trendDomain, xPosition } from '@balise/ui';
import { fill } from '@balise/i18n';
import { canonicalise } from '@balise/ledger';
import type { CarbonEstimate, Figure, MeasuredSession } from '@balise/evidence';
import type { Commitment } from './contents.js';
import type { Words } from './words.js';

const { ink, bandBreach } = BAND_COLORS;
const HAIRLINE = { stroke: ink, strokeWidth: 0.7 };

/** the two fills every drawing shares. they print in black, so nothing is told by colour alone. */
export function Fills() {
  return (
    <svg className="fills" width="0" height="0" aria-hidden="true">
      <pattern id="spread" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
        <line x1="0" y1="0" x2="0" y2="5" stroke={ink} strokeWidth=".8" strokeOpacity=".45" />
      </pattern>
      <pattern id="noise" width="4" height="4" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".6" fill={ink} fillOpacity=".45" />
      </pattern>
    </svg>
  );
}

/**
 * the runs of one figure on an axis that starts at zero: spread, floor, median,
 * and the limit it is held to. everything it shows is written beside it, so it
 * is not read out: chromium leaves a drawing without text out of a pdf's tags.
 * a figure without a grade gets no floor, and the dashes of a low one.
 */
export function Runs({ figure, limit }: { figure: Figure; limit?: number | undefined }) {
  const { median, min, max, floor, confidence } = figure;
  const noise = confidence !== null && floor.status === 'established' ? floor.value : null;
  const [width, height] = [150, 16];
  const top = Math.max(max, median + (noise ?? 0), limit ?? 0) * 1.04 || 1;
  const x = (at: number) => xPosition({ domainMin: 0, domainMax: top, rangeMin: 0.5, rangeMax: width - 1 }, at);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <line x1="0" y1="8" x2={width} y2="8" {...HAIRLINE} strokeOpacity=".45" />
      <line x1=".5" y1="4" x2=".5" y2="12" {...HAIRLINE} />
      {noise === null ? null : (
        <rect x={x(median - noise)} y="1" width={x(median + noise) - x(median - noise)} height="14" fill="url(#noise)" />
      )}
      <rect x={x(min)} y="4" width={x(max) - x(min)} height="8" fill="url(#spread)" {...HAIRLINE} />
      <line
        x1={x(median)}
        x2={x(median)}
        y1="1"
        y2="15"
        stroke={ink}
        strokeWidth="1.8"
        strokeDasharray={medianDashArray(confidence ?? 'low', 'compact')}
      />
      {limit === undefined ? null : <line x1={x(limit)} x2={x(limit)} y1="0" y2="16" stroke={bandBreach} strokeWidth="1.4" />}
    </svg>
  );
}

const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** the end of an axis of five even steps, each of them a number one can read. */
export function axisEnd(high: number): { end: number; decimals: number } {
  const least = (high * 1.15) / 5;
  const power = 10 ** Math.floor(Math.log10(least));
  const step = Number(((STEPS.find((candidate) => candidate * power >= least) ?? 10) * power).toPrecision(2));
  return { end: step * 5, decimals: (String(step).split('.')[1] ?? '').length };
}

export function Estimate({ estimate, session, words }: { estimate: CarbonEstimate; session: MeasuredSession; words: Words }) {
  const { t, grams, number } = words;
  const { low, high, reference, noise, inBand } = estimate;
  const { end, decimals } = axisEnd(Math.max(high, noise?.high ?? 0));
  return (
    <ToleranceBand
      size="canonical"
      register="print"
      scaleMin={0}
      scaleMax={end}
      median={reference.gCO2e}
      bandLow={low}
      bandHigh={high}
      {...(noise === null ? {} : { noiseLow: noise.low, noiseHigh: noise.high })}
      models={inBand.map((model) => ({
        name: model.id,
        version: model.specVersion,
        value: model.gCO2e!,
        isReference: model.id === reference.id,
      }))}
      referenceModel={{ id: reference.id, version: reference.specVersion }}
      confidence={session.reading.figures.transferred_bytes.confidence ?? 'low'}
      unitLabel="gCO2e"
      formatTick={(value) => number(value, decimals)}
      label={fill(t.estimate.drawing, {
        low: grams(low),
        high: grams(high),
        reference: `${reference.id}@${reference.specVersion}`,
        value: grams(reference.gCO2e),
      })}
    />
  );
}

/**
 * the sessions of a commitment against time. the line is cut where the
 * environment changed, because the two sides of the cut are not compared.
 */
export function History({ commitment, sessions, words }: { commitment: Commitment; sessions: MeasuredSession[]; words: Words }) {
  const { t, value } = words;
  const { metricId, threshold, unit, state } = commitment;
  const [width, height, left, right, top, bottom] = [640, 156, 74, 632, 12, 126];
  const points = sessions.map((session) => {
    const { median, min, max } = session.reading.figures[metricId];
    return { at: Date.parse(session.at), build: canonicalise(session.value.fingerprint), median, low: min, high: max };
  });
  const [first, last] = [points[0]!, points.at(-1)!];
  const domain = trendDomain(points, threshold);
  const x = (at: number) => xPosition({ domainMin: first.at, domainMax: last.at, rangeMin: left + 8, rangeMax: right - 8 }, at);
  const y = (at: number) => xPosition({ domainMin: Math.max(0, domain.min), domainMax: domain.max, rangeMin: bottom, rangeMax: top }, at);
  const segments: (typeof points)[] = [];
  for (const point of points) {
    if (segments.at(-1)?.[0]!.build === point.build) segments.at(-1)!.push(point);
    else segments.push([point]);
  }
  const [lowest, highest] = [Math.min(...points.map((point) => point.low)), Math.max(...points.map((point) => point.high))];
  const marks = [lowest, highest].filter((mark) => Math.abs(y(mark) - y(threshold)) > 11);
  const exceeds = (median: number) => state !== 'unsettled' && median > threshold;
  const ends = [sessions[0]!.at, sessions.at(-1)!.at] as const;
  const [from, to] = words.day(ends[0]) === words.day(ends[1]) ? ends.map(words.moment) : ends.map(words.day);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={fill(t.history.drawing, {
        ...{ commitment: commitment.text, count: points.length, from: from!, to: to! },
        threshold: value(threshold, unit),
      })}
    >
      <line x1={left} x2={right} y1={bottom} y2={bottom} {...HAIRLINE} />
      {segments.map((segment) => (
        <g key={segment[0]!.at}>
          <polygon fill="url(#spread)" points={envelopePolygon(segment, (index) => x(segment[index]!.at), y)} />
          <polyline
            fill="none"
            stroke={ink}
            strokeWidth="1.4"
            points={segment.map((point) => `${x(point.at)},${y(point.median)}`).join(' ')}
          />
        </g>
      ))}
      {points.map((point) => (
        <g key={point.at}>
          <line x1={x(point.at)} x2={x(point.at)} y1={y(point.low)} y2={y(point.high)} {...HAIRLINE} />
          <circle
            cx={x(point.at)}
            cy={y(point.median)}
            r="2.6"
            fill={exceeds(point.median) ? bandBreach : '#fff'}
            stroke={exceeds(point.median) ? bandBreach : ink}
            strokeWidth="1.2"
          />
        </g>
      ))}
      <line x1={left} x2={right} y1={y(threshold)} y2={y(threshold)} stroke={bandBreach} strokeWidth="1" strokeDasharray="4 3" />
      <g className="tick">
        {[...new Set(marks)].map((mark) => (
          <text key={mark} x={left - 6} y={y(mark) + 3} textAnchor="end">
            {value(mark, unit)}
          </text>
        ))}
        <text x={left - 6} y={y(threshold) + 3} textAnchor="end" fill={bandBreach}>
          {value(threshold, unit)}
        </text>
        <text x={left} y={height - 12}>
          {from}
        </text>
        <text x={right} y={height - 12} textAnchor="end">
          {to}
        </text>
      </g>
    </svg>
  );
}
