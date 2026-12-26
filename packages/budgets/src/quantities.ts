import type { Unit } from '@balise/schemas';
import { refuse, text } from './filled-in.js';

const BYTE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1_000,
  mb: 1_000_000,
  gb: 1_000_000_000,
  kib: 1_024,
  mib: 1_048_576,
  gib: 1_073_741_824,
};

/** `900KB` in bytes. a kilobyte on the wire is a thousand of them. */
function parseByteSize(written: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|kib|mib|gib)$/i.exec(written.trim());
  return match === null ? null : Number(match[1]) * BYTE_UNITS[match[2]!.toLowerCase()]!;
}

function parsePercent(written: string): number | null {
  const match = /^\+?(\d+(?:\.\d+)?)\s*%$/.exec(written.trim());
  return match === null ? null : Number(match[1]);
}

function parseCount(written: string): number | null {
  return /^\d+$/.test(written.trim()) ? Number(written) : null;
}

/** `250ms`, or `250`: every key it can stand under ends in `_ms`. */
function parseMilliseconds(written: string): number | null {
  const match = /^(\d+)\s*(?:ms)?$/.exec(written.trim());
  return match === null ? null : Number(match[1]);
}

interface Notation {
  parse: (written: string) => number | null;
  example: string;
}

const NOTATIONS: Partial<Record<Unit, Notation>> = {
  bytes: { parse: parseByteSize, example: '900KB' },
  pct: { parse: parsePercent, example: '30%' },
  count: { parse: parseCount, example: '60' },
  ms: { parse: parseMilliseconds, example: '250ms' },
};

/** how a limit on a metric is written, by the unit of the metric. */
export const notationOf = (unit: Unit): Notation => NOTATIONS[unit]!;

export interface Quantity {
  value: number;
  /** as it was written, so that a screen and the file cannot disagree. */
  sourceText: string;
}

export const quantity = (unit: Unit) =>
  text.transform((written, context): Quantity => {
    const { parse, example } = notationOf(unit);
    const value = parse(written);
    return value === null ? refuse(context, 'quantity', { example }) : { value, sourceText: written };
  });
