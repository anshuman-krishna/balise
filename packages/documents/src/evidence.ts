import { z } from 'zod';
import { SealedEntry, Sha256, type BudgetConfig, type LedgerEntry } from '@balise/schemas';
import { canonicalise, sha256 } from '@balise/ledger';
import { DocumentIssued } from '@balise/evidence';
import { locales, type Locale } from '@balise/i18n';
import { quotedSessions, readContents, readFiles } from './contents.js';
import { dayOf } from './words.js';

/** raised whenever the same evidence would give another page. a test holds it to that. */
export const TEMPLATE = 4;

export const DocumentKind = DocumentIssued.shape.kind;
export type DocumentKind = z.infer<typeof DocumentKind>;

export const Period = z.strictObject({ from: z.iso.date(), to: z.iso.date() });
export type Period = z.infer<typeof Period>;

/** what is wrong with the days a report is asked for, as of today. */
export function periodProblem({ from, to }: Period, now: Date): 'backwards' | 'ahead' | null {
  if (from > to) return 'backwards';
  return to > dayOf(now.toISOString()) ? 'ahead' : null;
}

/**
 * everything a document is drawn from, and nothing else: the same evidence
 * gives the same page, byte for byte. it travels inside the document.
 */
export const DocumentEvidence = z
  .strictObject({
    format: z.literal('balise-evidence/1'),
    kind: DocumentKind,
    locale: z.enum(locales),
    template: z.number().int().positive(),
    tool: z.string().min(1),
    generatedAt: z.iso.datetime(),
    /** the days an execution report covers, both included. */
    period: Period.nullable(),
    /** balise.yml and dossier.yml, to the letter. */
    config: z.string(),
    dossier: z.string(),
    /** the whole chain, without the payloads that do not concern this document. */
    entries: z.array(SealedEntry.strict()).min(1),
    /** the captures of the sessions the document quotes, by digest. */
    captures: z.record(Sha256, z.unknown()),
  })
  .refine(({ kind, period }) => (kind === 'rapport') === (period !== null), { path: ['period'] });
export type DocumentEvidence = z.infer<typeof DocumentEvidence>;

export const digestOf = (evidence: DocumentEvidence): Sha256 => sha256(canonicalise(evidence));

/**
 * whether a document has to show an entry. it goes by what a sealed entry still
 * shows, its kind, its subject and its date, so that a reader can tell a
 * measurement that was withheld from one that is none of the document's business.
 */
export function concerns(
  { kind, period }: Pick<DocumentEvidence, 'kind' | 'period'>,
  { scenarios }: Pick<BudgetConfig, 'scenarios'>,
  entry: SealedEntry,
): boolean {
  const day = dayOf(entry.createdAt);
  const within = period !== null && day >= period.from && day <= period.to;
  switch (entry.kind) {
    case 'run':
      // earlier sessions too: the noise floor of the ones it quotes comes from them.
      return scenarios.some((page) => page.id === entry.refId) && (period === null || day <= period.to);
    case 'budget_override':
      return kind === 'annexe' || within;
    case 'attestation':
      return kind === 'declaration';
    case 'report_generated':
      return within;
    default:
      return false;
  }
}

export interface DocumentRequest {
  kind: DocumentKind;
  locale: Locale;
  tool: string;
  now: Date;
  period: Period | null;
  config: string;
  dossier: string;
  entries: readonly LedgerEntry[];
  getCapture: (digest: Sha256) => Promise<unknown>;
}

/** picks out of a register what one document needs, and seals the rest. */
export async function gatherEvidence(request: DocumentRequest): Promise<DocumentEvidence> {
  const { kind, locale, tool, period, config, dossier } = request;
  const files = readFiles(request);
  const evidence: DocumentEvidence = {
    format: 'balise-evidence/1',
    ...{ kind, locale, template: TEMPLATE, tool, period, config, dossier },
    generatedAt: request.now.toISOString(),
    entries: request.entries.map((entry): SealedEntry => {
      if (concerns(request, files.config, entry)) return entry;
      const { payload: _withheld, ...sealed } = entry;
      return sealed;
    }),
    captures: {},
  };
  for (const session of quotedSessions(readContents(evidence))) {
    for (const { capture } of session.value.runs) evidence.captures[capture] = await request.getCapture(capture);
  }
  return evidence;
}
