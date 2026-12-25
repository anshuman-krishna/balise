import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {
  checkHtml,
  dayOf,
  digestOf,
  DOSSIER_FILE,
  FilesUnreadable,
  gatherEvidence,
  holds,
  readFiles,
  renderDocument,
  tellRegister,
  type DocumentEvidence,
  type DocumentKind,
  type Period,
} from '@balise/documents';
import { packagedFonts } from '@balise/documents/fonts';
import { CONFIG_FILE } from '@balise/budgets';
import { verifyRegister, type DocumentIssued } from '@balise/evidence';
import { fill, type Locale } from '@balise/i18n';
import { append, sha256 } from '@balise/ledger';
import { printPdf } from '@balise/runner';
import { UsageError, type Session } from '../io.js';
import { table } from '../print.js';
import { TOOL } from '../source.js';
import { fileProblems, readRecorded, readWritten, type Workspace } from '../workspace.js';
import { told } from './verify.js';

export interface DocumentCommand {
  kind: DocumentKind;
  /** the language of the document, which need not be the one the tool speaks. */
  locale: Locale;
  from?: string;
  to?: string;
  /** the folder the files go to. */
  out: string;
  /** without a pdf, which takes the pinned browser. */
  htmlOnly: boolean;
}

export async function document(session: Session, workspace: Workspace, command: DocumentCommand): Promise<number> {
  const { io, t } = session;
  const strings = t.cli.document;
  const { kind } = command;
  const { register } = workspace;
  const period = periodOf(session, command);
  const written = {
    config: await readWritten(session, workspace, CONFIG_FILE, 'balise init'),
    dossier: await readWritten(session, workspace, DOSSIER_FILE, 'balise init --dossier'),
  };
  try {
    readFiles({ kind, locale: session.locale, ...written });
  } catch (error) {
    throw error instanceof FilesUnreadable ? new UsageError(fileProblems(session, error.file, error.issues)) : error;
  }
  const { owner } = await readRecorded(session, workspace);
  const entries = await register.read(owner);
  const verified = await verifyRegister(entries, register.getCapture);
  if (verified.findings.length > 0) {
    io.err(`${strings.damaged}\n${told(tellRegister(verified, session.locale))}`);
    return 1;
  }

  const now = io.now();
  const evidence = await gatherEvidence({
    ...{ kind, period, ...written, entries, now, locale: command.locale, tool: TOOL },
    getCapture: register.getCapture,
  });
  const files = await draw(evidence, now, command.htmlOnly);
  const folder = resolve(workspace.folder, command.out);
  const saved = await save(folder, `${kind}-${period?.to ?? dayOf(evidence.generatedAt)}`, files);
  const payload: DocumentIssued = {
    ...{ format: 'balise-document/1', kind, evidence: digestOf(evidence) },
    files: saved.map(({ name, data }) => ({ name, sha256: sha256(data) })),
  };
  await append(register, { organizationId: owner, kind: 'report_generated', refId: kind, payload }, { now: io.now });

  for (const { name } of saved) io.out(relative(io.cwd, join(folder, name)));
  const head = entries.at(-1)!;
  io.out(table([[strings.evidence, payload.evidence], [fill(strings.head, { sequence: head.sequence }), head.entryHash]]));
  io.out(strings.writeDown);
  return 0;
}

function periodOf({ io, t }: Session, { kind, from, to }: DocumentCommand): Period | null {
  const { errors } = t.cli;
  if (kind !== 'rapport') {
    if (from !== undefined || to !== undefined) throw new UsageError(errors.periodUnused);
    return null;
  }
  if (from === undefined || to === undefined) throw new UsageError(errors.periodNeeded);
  for (const value of [from, to]) {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
    if (!real) throw new UsageError(fill(errors.badDate, { value }));
  }
  if (from > to) throw new UsageError(fill(errors.periodBackwards, { from, to }));
  if (to > dayOf(io.now().toISOString())) throw new UsageError(fill(errors.periodAhead, { to }));
  return { from, to };
}

interface Drawn {
  extension: 'html' | 'pdf';
  data: Uint8Array;
}

/** draws a document and reads it back, the way whoever receives it will. */
async function draw(evidence: DocumentEvidence, now: Date, htmlOnly: boolean): Promise<Drawn[]> {
  const fonts = await packagedFonts();
  const html = renderDocument(evidence, fonts);
  const page: Drawn = { extension: 'html', data: new TextEncoder().encode(html) };
  if (htmlOnly) {
    insist(holds(await checkHtml(html, fonts)));
    return [page];
  }
  const { checkPdf, sealPdf } = await import('@balise/documents/pdf');
  const data = sealPdf(await printPdf(html, now), evidence);
  insist(holds(await checkHtml(html, fonts)) && holds(await checkPdf(data, fonts)));
  return [{ extension: 'pdf', data }, page];
}

function insist(good: boolean): void {
  if (!good) throw new Error('the document does not check out against its own evidence, and was not written. this is a bug');
}

/** a document that was handed over is never written over: the second one of a day is numbered. */
async function save(folder: string, base: string, files: readonly Drawn[]): Promise<{ name: string; data: Uint8Array }[]> {
  await mkdir(folder, { recursive: true });
  const taken = new Set(await readdir(folder));
  const named = (number: number) =>
    files.map(({ extension, data }) => ({ name: `${base}${number === 1 ? '' : `-${number}`}.${extension}`, data }));
  let number = 1;
  while (named(number).some(({ name }) => taken.has(name))) number += 1;
  for (const { name, data } of named(number)) await writeFile(join(folder, name), data, { flag: 'wx' });
  return named(number);
}
