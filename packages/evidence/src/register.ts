import { z } from 'zod';
import {
  AssessmentStatus,
  BudgetOverride,
  Sha256,
  type LedgerEntryKind,
  type SealedEntry,
} from '@balise/schemas';
import { Session } from './session.js';

/** an answer someone put their name to. the entry's date is the date of the answer. */
export const Attestation = z.strictObject({
  format: z.literal('balise-attestation/1'),
  pack: z.string().regex(/^[^@]+@[^@]+$/),
  criterionId: z.string().min(1),
  status: AssessmentStatus,
  justification: z.string().min(1).optional(),
  attestedBy: z.string().min(1),
  evidenceRefs: z.array(z.string().min(1)).default([]),
});
export type Attestation = z.infer<typeof Attestation>;

export const OverridePayload = BudgetOverride.omit({ recordedAt: true, ledgerRef: true });
export type OverridePayload = z.infer<typeof OverridePayload>;

/** a document that was handed out, by the hash of its evidence and of its file. */
export const DocumentIssued = z.strictObject({
  format: z.literal('balise-document/1'),
  kind: z.enum(['annexe', 'rapport', 'declaration']),
  evidence: Sha256,
  files: z.array(z.strictObject({ name: z.string().min(1), sha256: Sha256 })).min(1),
});
export type DocumentIssued = z.infer<typeof DocumentIssued>;

export interface Recorded<T> {
  hash: string;
  sequence: number;
  at: string;
  value: T;
}

export interface Unreadable {
  sequence: number;
  hash: string;
  kind: LedgerEntryKind;
  detail: string;
}

export interface Withdrawn {
  sequence: number;
  hash: string;
  kind: LedgerEntryKind;
  reason: string;
  /** the entry that withdrew it. */
  by: string;
}

/** what the entries of one organisation's chain say, by kind. */
export interface Register {
  sessions: Recorded<Session>[];
  attestations: Recorded<Attestation>[];
  overrides: Recorded<OverridePayload>[];
  documents: Recorded<DocumentIssued>[];
  /**
   * entries a later one replaced. their figures count nowhere, and they stay
   * listed: a measurement that was set aside is something a reader must see.
   */
  withdrawn: Withdrawn[];
  /** entries this version cannot read. never skipped in silence. */
  unreadable: Unreadable[];
  sealedCount: number;
}

export function readRegister(entries: readonly SealedEntry[]): Register {
  const register: Register = {
    sessions: [],
    attestations: [],
    overrides: [],
    documents: [],
    withdrawn: [],
    unreadable: [],
    sealedCount: 0,
  };
  const replaced = new Map(
    entries.flatMap((entry) => (entry.supersedes === undefined ? [] : [[entry.supersedes.entryHash, entry] as const])),
  );

  for (const entry of entries) {
    const by = replaced.get(entry.entryHash);
    if (by !== undefined) {
      register.withdrawn.push({
        sequence: entry.sequence,
        hash: entry.entryHash,
        kind: entry.kind,
        reason: by.supersedes!.reason,
        by: by.entryHash,
      });
      continue;
    }
    if (entry.payload === undefined) {
      register.sealedCount += 1;
      continue;
    }
    const keep = <T>(shape: z.ZodType<T>, into: Recorded<T>[]) => {
      const parsed = shape.safeParse(entry.payload);
      if (parsed.success) {
        into.push({ hash: entry.entryHash, sequence: entry.sequence, at: entry.createdAt, value: parsed.data });
        return;
      }
      const issue = parsed.error.issues[0]!;
      register.unreadable.push({
        sequence: entry.sequence,
        hash: entry.entryHash,
        kind: entry.kind,
        detail: `${issue.path.join('.') || 'payload'}: ${issue.message}`,
      });
    };
    switch (entry.kind) {
      case 'run':
        keep(Session, register.sessions);
        break;
      case 'attestation':
        keep(Attestation, register.attestations);
        break;
      case 'budget_override':
        keep(OverridePayload, register.overrides);
        break;
      case 'report_generated':
        keep(DocumentIssued, register.documents);
        break;
      default:
        register.unreadable.push({
          sequence: entry.sequence,
          hash: entry.entryHash,
          kind: entry.kind,
          detail: 'nothing reads this kind of entry yet',
        });
    }
  }
  return register;
}
