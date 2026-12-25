import type { LedgerEntryKind, SealedEntry, Sha256 } from '@balise/schemas';
import { verifyRegister, type RegisterCheck } from '@balise/evidence';
import { blocksOf, differences, type Difference } from './compare.js';
import { FilesUnreadable, quotedSessions, readContents, type Contents } from './contents.js';
import { concerns, digestOf, DocumentEvidence, TEMPLATE } from './evidence.js';
import { EVIDENCE_ID, renderDocument } from './render.js';
import type { Fonts } from './style.js';

/** the file is not a document of this tool, or not one it can read. */
export class NotADocument extends Error {
  override name = 'NotADocument';
}

export type EvidenceFinding =
  /** the document reports on what the entry is about, and its content was taken out. */
  | { check: 'withheld'; sequence: number; kind: LedgerEntryKind; refId: string }
  /** a capture that no session the document quotes refers to. */
  | { check: 'stray-capture'; digest: string }
  /** the document says it was drawn up before the last entry it carries was recorded. */
  | { check: 'dated-before'; generatedAt: string; lastEntry: string };

export interface EvidenceCheck {
  evidence: DocumentEvidence;
  digest: Sha256;
  register: RegisterCheck;
  findings: EvidenceFinding[];
  /** null where the evidence cannot be read as a document at all. */
  contents: Contents | null;
  /** why, when it cannot. */
  unreadable: string | null;
}

/** what the page of a document says, against what its evidence gives. */
export type PageCheck =
  | { status: 'same' }
  /** something a reader sees was changed. */
  | { status: 'text-differs'; differences: (Difference & { page?: number })[] }
  /** the words are the right ones, and the file is not. */
  | { status: 'look-differs' }
  /** drawn by a version whose pages this one does not draw. the evidence is checked all the same. */
  | { status: 'other-template'; template: number }
  | { status: 'not-drawn' };

/** checks the evidence by itself: chain, captures, figures, and that nothing which matters was withheld. */
export async function checkEvidence(raw: unknown): Promise<EvidenceCheck> {
  const parsed = DocumentEvidence.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new NotADocument(`evidence, ${issue.path.join('.') || 'format'}: ${issue.message}`);
  }
  // the page and its digest come from what the file holds, not from what the schema made of it.
  const evidence = raw as DocumentEvidence;

  let contents: Contents | null = null;
  let unreadable: string | null = null;
  try {
    contents = readContents(evidence);
  } catch (error) {
    if (!(error instanceof FilesUnreadable)) throw error;
    unreadable = error.message;
  }
  const quoted = new Set(contents === null ? [] : quotedSessions(contents).map((session) => session.hash));
  const register = await verifyRegister(
    evidence.entries,
    (digest) => (Object.hasOwn(evidence.captures, digest) ? evidence.captures[digest] : undefined),
    (hash) => quoted.has(hash),
  );

  const findings: EvidenceFinding[] = [];
  if (contents !== null) {
    const { config } = contents;
    findings.push(
      ...evidence.entries
        .filter((entry) => entry.payload === undefined && concerns(evidence, config, entry))
        .map(({ sequence, kind, refId }) => ({ check: 'withheld' as const, sequence, kind, refId })),
    );
    const named = new Set(quotedSessions(contents).flatMap(({ value }) => value.runs.map((run) => run.capture)));
    findings.push(
      ...Object.keys(evidence.captures)
        .filter((digest) => !named.has(digest))
        .map((digest) => ({ check: 'stray-capture' as const, digest })),
    );
  }
  const lastEntry = evidence.entries.at(-1)!.createdAt;
  if (Date.parse(evidence.generatedAt) < Date.parse(lastEntry)) {
    findings.push({ check: 'dated-before', generatedAt: evidence.generatedAt, lastEntry });
  }
  return { evidence, digest: digestOf(evidence), register, findings, contents, unreadable };
}

/** the evidence inside an html document. */
export function evidenceInHtml(html: string): unknown {
  const opening = `<script type="application/json" id="${EVIDENCE_ID}">`;
  const parts = html.split(opening);
  if (parts.length !== 2) throw new NotADocument(parts.length < 2 ? 'no evidence inside' : 'evidence inside twice');
  return parseEvidence(parts[1]!.split('</script>', 1)[0]!);
}

export function parseEvidence(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new NotADocument('its evidence is not json');
  }
}

/** the page the evidence gives, or why this version cannot say. */
export function expectedPage(check: EvidenceCheck, fonts: Fonts): { html: string } | { page: PageCheck } {
  const { evidence, contents, register } = check;
  if (evidence.template !== TEMPLATE) return { page: { status: 'other-template', template: evidence.template } };
  const incomplete = register.findings.some(({ check: what }) => what === 'capture-missing' || what === 'capture-altered');
  if (contents === null || incomplete) return { page: { status: 'not-drawn' } };
  return { html: renderDocument(evidence, fonts) };
}

export interface HtmlCheck extends EvidenceCheck {
  page: PageCheck;
}

export async function checkHtml(html: string, fonts: Fonts): Promise<HtmlCheck> {
  const check = await checkEvidence(evidenceInHtml(html));
  const expected = expectedPage(check, fonts);
  if ('page' in expected) return { ...check, page: expected.page };
  if (expected.html === html) return { ...check, page: { status: 'same' } };
  const shown = blocksOf(html).map((block) => block.text).join(' ');
  const found = differences(blocksOf(expected.html), shown);
  return { ...check, page: found.length > 0 ? { status: 'text-differs', differences: found } : { status: 'look-differs' } };
}

export type Continuity =
  | { status: 'continues'; added: number }
  /** the first entry that is no longer the one the earlier document carried. */
  | { status: 'rewritten'; sequence: number }
  | { status: 'shorter'; missing: number };

/** whether a register only grew since an earlier document, or since a hash someone wrote down. */
export function continues(
  entries: readonly Pick<SealedEntry, 'entryHash' | 'sequence'>[],
  earlier: readonly Pick<SealedEntry, 'entryHash' | 'sequence'>[],
): Continuity {
  for (const [index, { entryHash, sequence }] of earlier.entries()) {
    if (entries[index] === undefined) return { status: 'shorter', missing: earlier.length - entries.length };
    if (entries[index].entryHash !== entryHash) return { status: 'rewritten', sequence };
  }
  return { status: 'continues', added: entries.length - earlier.length };
}

/** nothing in a document contradicts anything else in it. */
export function holds({ register, findings, unreadable, page }: EvidenceCheck & { page: PageCheck }): boolean {
  return register.findings.length === 0 && findings.length === 0 && unreadable === null && page.status === 'same';
}

/** undecided: the evidence is sound, and this version cannot draw the pages it would have to be compared with. */
export function verdictOf(check: EvidenceCheck & { page: PageCheck }): 'holds' | 'fails' | 'undecided' {
  if (holds(check)) return 'holds';
  const sound = holds({ ...check, page: { status: 'same' } });
  return sound && check.page.status === 'other-template' ? 'undecided' : 'fails';
}
