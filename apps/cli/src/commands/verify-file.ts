import { readFile, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import {
  checkHtml,
  continues,
  NotADocument,
  renderDocument,
  tellDifferences,
  tellDocument,
  titleOf,
  verdictOf,
  type EvidenceCheck,
  type PageCheck,
} from '@balise/documents';
import { packagedFonts } from '@balise/documents/fonts';
import type { PdfCheck } from '@balise/documents/pdf';
import { fill, fillCount } from '@balise/i18n';
import { BrowserMissing, printPdf } from '@balise/runner';
import { UsageError, type Session } from '../io.js';
import { writeNew } from '../workspace.js';
import { told } from './verify.js';

export interface VerifyFile {
  file: string;
  /** a document handed over earlier, whose register this one has to go on from. */
  after?: string;
  /** a hash of the register someone wrote down, or the first half of one. */
  expect?: string;
  /** where to write the page the evidence gives. */
  rebuild?: string;
}

type FileCheck = EvidenceCheck & { page: PageCheck; pdf: PdfCheck | null };

/** something compared beyond the file itself. */
interface Compared {
  good: boolean;
  text: string;
}

/** a document that quotes a hundred pages is a tenth of it. */
const LARGEST_MB = 64;

const EXIT = { holds: 0, fails: 1, undecided: 2 } as const;

export async function verifyFile(session: Session, { file, after, expect, rebuild }: VerifyFile): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.verifyFile;
  const check = await open(session, file);
  const { evidence, contents, page, pdf } = check;

  const title = titleOf(check, locale);
  if (title !== null) io.out(title);
  const { rows, problems } = tellDocument(check, pdf?.pages ?? null, locale);
  const drawings = pdf === null || page.status !== 'same' ? null : await printAgain(session, check, pdf);
  io.out(told({ rows: [...rows, ...(drawings === null ? [] : [[strings.print, drawings.text] as [string, string]])], problems }));
  const { places, more } = tellDifferences(page, locale);
  for (const { where, shown, expected } of places) {
    io.out(`\n  ${where}\n    ${fill(strings.shows, { shown })}\n    ${fill(strings.gives, { expected })}`);
  }
  if (more !== null) io.out(`\n  ${more}`);

  const chained = [
    ...(after === undefined ? [] : [await sinceDocument(session, check, after)]),
    ...(expect === undefined ? [] : [sinceHash(session, check, expect)]),
  ];
  io.out(['', ...chained.map(({ text }) => text)].join('\n'));
  if (rebuild !== undefined) {
    if (contents === null || page.status === 'not-drawn') throw new UsageError(strings.cannotRebuild);
    await writeNew(session, resolve(io.cwd, rebuild), renderDocument(evidence, await packagedFonts()));
    io.out(fill(strings.rebuilt, { file: rebuild }));
  }

  const agreed = [...chained, ...(drawings === null ? [] : [drawings])].every(({ good }) => good);
  const verdict = agreed ? verdictOf(check) : 'fails';
  io.out(t.verify.document.verdicts[verdict]);
  if (verdict === 'holds' && chained.length === 0) io.out(strings.limits);
  return EXIT[verdict];
}

async function open(session: Session, file: string): Promise<FileCheck> {
  const { io, t } = session;
  const path = resolve(io.cwd, file);
  const { size } = await stat(path).catch(() => {
    throw new UsageError(fill(t.cli.errors.noSuchFile, { file }));
  });
  if (size > LARGEST_MB * 1_000_000) throw new UsageError(fill(t.cli.errors.tooLarge, { file, limit: LARGEST_MB }));
  const data = await readFile(path);
  const fonts = await packagedFonts();
  try {
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') return { ...(await checkHtml(data.toString('utf8'), fonts)), pdf: null };
    const { checkPdf } = await import('@balise/documents/pdf');
    const pdf = await checkPdf(data, fonts);
    return { ...pdf, pdf };
  } catch (error) {
    if (!(error instanceof NotADocument)) throw error;
    throw new UsageError(fill(t.cli.errors.notADocument, { file: basename(file), detail: error.message }));
  }
}

/**
 * the words of a pdf say nothing of what was painted over them. the browser
 * that printed it prints the same evidence to the same bytes, so where it is
 * installed it is asked to.
 */
async function printAgain({ t }: Session, { evidence }: FileCheck, { printed }: PdfCheck): Promise<Compared> {
  const strings = t.cli.verifyFile;
  try {
    const { pages, printer } = await printPdf(renderDocument(evidence, await packagedFonts()), new Date(evidence.generatedAt));
    if (printer !== printed.printer) return { good: true, text: fill(strings.printOther, { printer: printed.printer }) };
    const same = Buffer.compare(pages, printed.pages) === 0;
    return { good: same, text: same ? strings.printSame : strings.printDiffers };
  } catch (error) {
    if (error instanceof BrowserMissing) return { good: true, text: strings.printMissing };
    throw error;
  }
}

async function sinceDocument(session: Session, { evidence }: FileCheck, file: string): Promise<Compared> {
  const { t, locale } = session;
  const strings = t.cli.verifyFile.since;
  const earlier = await open(session, file);
  if (earlier.register.findings.some(({ check }) => check === 'chain')) return { good: false, text: fill(strings.damaged, { file }) };
  const going = continues(evidence.entries, earlier.evidence.entries);
  switch (going.status) {
    case 'continues':
      return { good: true, text: fillCount(locale, strings.continues, going.added, { file }) };
    case 'rewritten':
      return { good: false, text: fill(strings.rewritten, { file, sequence: going.sequence }) };
    case 'shorter':
      return { good: false, text: fillCount(locale, strings.shorter, going.missing, { file }) };
  }
}

function sinceHash({ t, locale }: Session, { evidence }: FileCheck, hash: string): Compared {
  const strings = t.cli.verifyFile.since;
  // the foot of a page prints the first sixteen digits. fewer would match by chance.
  if (!/^[0-9a-f]{16,64}$/i.test(hash)) throw new UsageError(t.cli.errors.badHash);
  const entry = evidence.entries.find(({ entryHash }) => entryHash.startsWith(hash.toLowerCase()));
  if (entry === undefined) return { good: false, text: fill(strings.unknownHash, { hash }) };
  const added = evidence.entries.at(-1)!.sequence - entry.sequence;
  return { good: true, text: fillCount(locale, strings.knownHash, added, { sequence: entry.sequence }) };
}
