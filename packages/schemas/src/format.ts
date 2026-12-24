import type { Unit } from './metrics.js';

/**
 * display formatting, applied at the edge only. stored values stay raw
 * (invariant 6). this lives beside `Unit` rather than in a surface, because a
 * measurement has to read the same on the screen, in the check comment and in
 * a document. two implementations of "842 KB" is how they start to disagree.
 */

/** written as an escape: it was once typed as an ordinary space, and figures broke across lines. */
export const NARROW_NBSP = '\u202f';

export function formatInt(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, NARROW_NBSP);
  return sign + grouped;
}

/** how numbers are written: a decimal point and KB, or a decimal comma and ko. */
export type Notation = 'en' | 'fr';

const BYTE_UNITS: Record<Notation, { bytes: string; kilobytes: string }> = {
  en: { bytes: 'B', kilobytes: 'KB' },
  fr: { bytes: 'o', kilobytes: 'ko' },
};

export function formatNumber(value: number, decimals: number, notation: Notation = 'en'): string {
  const fixed = Math.abs(value).toFixed(decimals);
  const [intPart = '0', fracPart] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, NARROW_NBSP);
  const sign = value < 0 ? '-' : '';
  if (fracPart === undefined) return `${sign}${grouped}`;
  return `${sign}${grouped}${notation === 'fr' ? ',' : '.'}${fracPart}`;
}

export function formatSigned(value: number, decimals = 0, notation: Notation = 'en'): string {
  const body = formatNumber(Math.abs(value), decimals, notation);
  return value >= 0 ? `+${body}` : `-${body}`;
}

/**
 * below ten kilobytes a whole-kilobyte figure throws away most of what was
 * measured: a 7 380 byte noise floor and a 7 490 byte one both read "7 KB",
 * and the same number then disagrees with itself between a chart that keeps a
 * decimal and a document that does not. so one decimal under 10 KB, whole
 * kilobytes above it, which leaves at least two significant figures anywhere
 * the unit is kilobytes.
 */
const KB_DECIMAL_BELOW = 10_000;

function kilobytes(value: number, notation: Notation): string {
  return Math.abs(value) < KB_DECIMAL_BELOW
    ? formatNumber(value / 1_000, 1, notation)
    : formatInt(value / 1_000);
}

/**
 * a measured value with its unit. bytes are stored in bytes and shown in
 * kilobytes past a thousand, because a page weight in bytes is unreadable and
 * a delta of 840 bytes is not. the unit is always written out: a bare number
 * is not a measurement.
 */
export function formatMeasured(value: number, unit: Unit, notation: Notation = 'en'): string {
  const names = BYTE_UNITS[notation];
  switch (unit) {
    case 'bytes':
      return Math.abs(value) < 1_000
        ? `${formatInt(value)} ${names.bytes}`
        : `${kilobytes(value, notation)} ${names.kilobytes}`;
    case 'pct':
      return `${formatNumber(value, 1, notation)} %`;
    case 'ms':
      return `${formatInt(value)} ms`;
    default:
      return formatInt(value);
  }
}

/**
 * grams per view. at a french grid a page lands near 0.08, where two decimals
 * would round two different pages to the same figure.
 */
export function formatGrams(value: number, notation: Notation = 'en'): string {
  return formatNumber(value, 3, notation);
}

/** the same, signed, for a delta. a percentage delta is in points. */
export function formatMeasuredSigned(value: number, unit: Unit, notation: Notation = 'en'): string {
  const names = BYTE_UNITS[notation];
  switch (unit) {
    case 'bytes':
      return Math.abs(value) < 1_000
        ? `${formatSigned(value)} ${names.bytes}`
        : `${formatSigned(value / 1_000, Math.abs(value) < KB_DECIMAL_BELOW ? 1 : 0, notation)} ${names.kilobytes}`;
    case 'pct':
      return `${formatSigned(value, 1, notation)} pt`;
    case 'ms':
      return `${formatSigned(value)} ms`;
    default:
      return formatSigned(value);
  }
}
