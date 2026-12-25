import { formatGrams, formatMeasured, formatNumber, type CachePass, type MetricId, type Unit } from '@balise/schemas';
import { catalogs, fill, fillCount, type Counted, type Locale } from '@balise/i18n';

// dates are put together here, from numbers and the catalog's month names. the
// platform's own wording changes from one version to the next, and the same
// evidence has to give the same page on the reader's machine as on the author's.
const PARIS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

type Clock = Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>;

function clock(iso: string): Clock {
  return Object.fromEntries(PARIS.formatToParts(new Date(iso)).map((part) => [part.type, part.value])) as Clock;
}

/** the day an instant falls on in paris, as 2026-12-24. */
export function dayOf(iso: string): string {
  const { year, month, day } = clock(iso);
  return `${year}-${month}-${day}`;
}

/** the embedded fonts have no narrow no-break space, and a glyph from elsewhere would differ by machine. */
const plain = (text: string) => text.replaceAll('\u202f', '\u00a0');

/** how a document says things in its language. */
export function words(locale: Locale) {
  const t = catalogs[locale].documents;
  /** 2026-12-24, or the paris day of an instant. */
  const day = (date: string) => {
    const [year, month, number] = (date.includes('T') ? dayOf(date) : date).split('-') as [string, string, string];
    return fill(t.day, { day: number === '01' ? t.first : Number(number), month: t.months[Number(month) - 1]!, year });
  };
  return {
    locale,
    t,
    day,
    moment: (iso: string) => {
      const { hour, minute } = clock(iso);
      return fill(t.moment, { day: day(iso), hour, minute });
    },
    count: (forms: Counted, count: number, values?: Record<string, string | number>) =>
      fillCount(locale, forms, count, values),
    metric: (id: MetricId) => t.metrics[id],
    pass: (pass: CachePass) => t.passes[pass],
    value: (value: number, unit: Unit) => plain(formatMeasured(value, unit, locale)),
    grams: (value: number) => plain(formatGrams(value, locale)),
    percent: (ratio: number) => plain(formatMeasured(ratio * 100, 'pct', locale)),
    number: (value: number, decimals = 0) => plain(formatNumber(value, decimals, locale)),
  };
}

export type Words = ReturnType<typeof words>;
