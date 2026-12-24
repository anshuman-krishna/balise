import { formatMeasured, formatMeasuredSigned, formatNumber, type MetricId, type Unit } from '@balise/schemas';
import type { Locale } from '@balise/i18n';

// few terminals have the narrow no-break space in their font.
const plain = (text: string) => text.replaceAll('\u202f', ' ');

export const measured = (value: number, unit: Unit, locale: Locale) => plain(formatMeasured(value, unit, locale));
export const signed = (value: number, unit: Unit, locale: Locale) => plain(formatMeasuredSigned(value, unit, locale));
export const grams = (value: number, locale: Locale) => plain(formatNumber(value, 2, locale));
export const shortHash = (hash: string) => hash.slice(0, 12);

export function when(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Paris',
  }).format(new Date(iso));
}

/** columns two spaces apart. a leading `>` in `align` puts a column to the right. */
export function table(rows: readonly (readonly string[])[], align = ''): string {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, cell.length);
    });
  }
  return rows
    .map((row) =>
      `  ${row
        .map((cell, index) => (align[index] === '>' ? cell.padStart(widths[index]!) : cell.padEnd(widths[index]!)))
        .join('  ')}`.trimEnd(),
    )
    .join('\n');
}

export const METRIC_ORDER: readonly MetricId[] = [
  'transferred_bytes',
  'request_count',
  'dom_node_count',
  'js_execution_ms',
  'third_party_bytes',
  'third_party_share_pct',
];
