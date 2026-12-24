import {
  RawCapture,
  type LedgerEntryKind,
  type MetricId,
  type SealedEntry,
  type Sha256,
  type VerificationFailure,
} from '@balise/schemas';
import { canonicalise, sha256, verifyEntries } from '@balise/ledger';
import { extractMetrics } from '@balise/measure-core';
import { readRegister } from './register.js';

export type RegisterFinding =
  | { check: 'chain'; sequence: number; reason: VerificationFailure['reason'] }
  | { check: 'capture-missing' | 'capture-altered'; sequence: number; run: number; digest: Sha256 }
  | { check: 'metric'; sequence: number; run: number; metricId: MetricId; recorded: number; recomputed: number }
  | { check: 'unreadable'; sequence: number; kind: LedgerEntryKind; detail: string };

export interface RegisterCheck {
  entries: number;
  sealed: number;
  /** captures found and matching their digest. */
  captures: number;
  /** values recomputed from a capture. */
  metrics: number;
  /** the hash of the last entry. it covers everything before it. */
  head: string | null;
  findings: RegisterFinding[];
}

/**
 * everything a register can be caught at from the inside: each hash, each
 * link, each capture against its digest, and each recorded value against the
 * capture it came from. a register rewritten from start to end passes, which is
 * why the head hash is part of the answer: compare it with one written down
 * earlier.
 *
 * `capturesOf` may leave a session's captures out on purpose. it returns false
 * for those, and they are not reported missing.
 */
export async function verifyRegister(
  entries: readonly SealedEntry[],
  readCapture: (digest: Sha256) => Promise<unknown> | unknown,
  capturesOf: (sessionHash: string) => boolean = () => true,
): Promise<RegisterCheck> {
  const register = readRegister(entries);
  const chain = verifyEntries(entries, entries[0]?.organizationId);
  const findings: RegisterFinding[] = [
    ...(chain.status === 'broken'
      ? chain.failures.map(({ sequence, reason }) => ({ check: 'chain' as const, sequence, reason }))
      : []),
    ...register.unreadable.map(({ sequence, kind, detail }) => ({ check: 'unreadable' as const, sequence, kind, detail })),
  ];
  let captures = 0;
  let metrics = 0;

  for (const session of register.sessions) {
    if (!capturesOf(session.hash)) continue;
    for (const [index, run] of session.value.runs.entries()) {
      const at = { sequence: session.sequence, run: index + 1, digest: run.capture };
      let stored: unknown;
      try {
        stored = await readCapture(run.capture);
      } catch {
        findings.push({ check: 'capture-altered', ...at });
        continue;
      }
      if (stored === undefined) {
        findings.push({ check: 'capture-missing', ...at });
        continue;
      }
      const parsed = RawCapture.safeParse(stored);
      if (!parsed.success || sha256(canonicalise(stored)) !== run.capture) {
        findings.push({ check: 'capture-altered', ...at });
        continue;
      }
      captures += 1;
      const recomputed = new Map(extractMetrics(parsed.data).values.map((value) => [value.metricId, value.value]));
      for (const { metricId, value } of run.values) {
        metrics += 1;
        const expected = recomputed.get(metricId);
        if (expected !== value) {
          findings.push({
            check: 'metric',
            sequence: session.sequence,
            run: index + 1,
            metricId,
            recorded: value,
            recomputed: expected ?? Number.NaN,
          });
        }
      }
    }
  }
  findings.sort((a, b) => a.sequence - b.sequence);
  return {
    entries: entries.length,
    sealed: entries.filter((entry) => entry.payload === undefined).length,
    captures,
    metrics,
    head: entries.at(-1)?.entryHash ?? null,
    findings,
  };
}
