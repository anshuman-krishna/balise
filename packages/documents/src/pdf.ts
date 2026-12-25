import { z } from 'zod';
import { Sha256 } from '@balise/schemas';
import { sha256 } from '@balise/ledger';
import { blocksOf, differences, squeeze, type Difference } from './compare.js';
import type { DocumentEvidence } from './evidence.js';
import { footOf, type Fonts } from './style.js';
import {
  checkEvidence,
  expectedPage,
  NotADocument,
  parseEvidence,
  type EvidenceCheck,
  type PageCheck,
} from './verify.js';
import { words } from './words.js';

const EVIDENCE = 'balise-evidence.json';
const PRINTED = 'balise-printed.json';

/** the pages as a browser printed them, before anything was attached, and which browser on which platform. */
export interface PrintedPages {
  pages: Uint8Array;
  printer: string;
}

const Printed = z.strictObject({
  length: z.number().int().positive(),
  sha256: Sha256,
  printer: z.string().min(1).max(200),
});

const latin1 = new TextDecoder('latin1');
const utf8 = new TextEncoder();
/** strings in the structure of a pdf are written as latin-1. every one written here is ascii. */
const ascii = (text: string) => utf8.encode(text);

function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/**
 * appends files to a pdf as an incremental update, the way the format provides
 * for: nothing before it is touched. the files go in uncompressed, so the same
 * pages and the same files always give the same bytes.
 */
export function attach(pages: Uint8Array, files: readonly { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const text = latin1.decode(pages);
  const tail = /trailer\s*<<([\s\S]*?)>>\s*startxref\s+(\d+)\s+%%EOF\s*$/.exec(text.slice(-1024));
  const size = Number(/\/Size (\d+)/.exec(tail?.[1] ?? '')?.[1]);
  const root = /\/Root (\d+) 0 R/.exec(tail?.[1] ?? '')?.[1];
  const info = /\/Info \d+ 0 R/.exec(tail?.[1] ?? '')?.[0] ?? '';
  const start = text.lastIndexOf(`\n${root} 0 obj`);
  const catalog = /^\n\d+ 0 obj\s*<<([\s\S]*?)>>\s*endobj/.exec(text.slice(start))?.[1];
  if (tail === null || Number.isNaN(size) || root === undefined || catalog === undefined || catalog.includes('/Names')) {
    throw new Error('this pdf is not laid out the way the pinned browser writes them');
  }

  const parts: Uint8Array[] = [pages];
  let offset = pages.length;
  const offsets: [number, number][] = [];
  const write = (chunk: Uint8Array) => {
    parts.push(chunk);
    offset += chunk.length;
  };
  const object = (number: number, ...body: Uint8Array[]) => {
    offsets.push([number, offset]);
    write(ascii(`${number} 0 obj\n`));
    body.forEach(write);
    write(ascii('\nendobj\n'));
  };

  const names = files.map((file, index) => `(${file.name}) ${size + index * 2} 0 R`).join(' ');
  object(Number(root), ascii(`<<${catalog.trimEnd()}\n/Names <</EmbeddedFiles <</Names [${names}]>>>>>>`));
  files.forEach(({ name, data }, index) => {
    const [spec, stream] = [size + index * 2, size + index * 2 + 1];
    object(spec, ascii(`<</Type /Filespec /F (${name}) /UF (${name}) /EF <</F ${stream} 0 R>>>>`));
    object(
      stream,
      ascii(`<</Type /EmbeddedFile /Subtype /application#2Fjson /Length ${data.length} /Params <</Size ${data.length}>>>>\nstream\n`),
      data,
      ascii('\nendstream'),
    );
  });

  const at = offset;
  const rows = [...offsets].sort(([a], [b]) => a - b);
  const table = rows.map(([number, where]) => `${number} 1\n${String(where).padStart(10, '0')} 00000 n \n`).join('');
  write(
    ascii(
      `xref\n${table}trailer\n<</Size ${size + files.length * 2} /Root ${root} 0 R ${info} /Prev ${tail[2]}>>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return join(parts);
}

/** the pdf of a document: the pages the browser printed, with the evidence and their digest attached. */
export function sealPdf({ pages, printer }: PrintedPages, evidence: DocumentEvidence): Uint8Array<ArrayBuffer> {
  const printed: z.infer<typeof Printed> = { length: pages.length, sha256: sha256(pages), printer };
  return attach(pages, [
    { name: EVIDENCE, data: utf8.encode(JSON.stringify(evidence)) },
    { name: PRINTED, data: utf8.encode(JSON.stringify(printed)) },
  ]);
}

export interface PdfContents {
  /** the text of each page, in the order it was written. */
  pages: string[];
  attachments: Map<string, Uint8Array>;
}

export async function readPdf(file: Uint8Array): Promise<PdfContents> {
  const { getDocument } = await pdfjs();
  // pdf.js takes the buffer over, so it is given one of its own.
  const loading = getDocument({ data: new Uint8Array(file), verbosity: 0, useSystemFonts: false, disableFontFace: true });
  try {
    const document = await loading.promise;
    const attachments = new Map<string, Uint8Array>();
    for (const name of (await document.getAttachments())?.keys() ?? []) {
      const content = await document.getAttachmentContent(name);
      if (content !== null) attachments.set(name, content);
    }
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const { items } = await (await document.getPage(number)).getTextContent();
      pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '));
    }
    return { pages, attachments };
  } catch (error) {
    throw new NotADocument(error instanceof Error ? error.message : String(error));
  } finally {
    await loading.destroy();
  }
}

/** pdf.js draws as well as reads. outside a browser it looks for a canvas while it loads, and warns that there is none. */
export async function pdfjs() {
  // its worker runs on this thread. left alone it looks for the file next to its own, where a bundle has none.
  // @ts-expect-error the package describes every file of its own but this one.
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  if ('DOMMatrix' in globalThis) return import('pdfjs-dist/legacy/build/pdf.mjs');
  for (const name of ['DOMMatrix', 'ImageData', 'Path2D']) Object.assign(globalThis, { [name]: class {} });
  const { warn } = console;
  console.warn = () => {};
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs');
  } finally {
    console.warn = warn;
  }
}

export interface PdfCheck extends EvidenceCheck {
  page: PageCheck;
  pages: number;
  /** the pages as they were printed. whoever has the same browser can print them again and compare. */
  printed: PrintedPages;
  /** false when a byte of the file is not where the tool puts it. */
  intact: boolean;
}

/** the text of the pages without the line at their foot, and the pages where that line is not the expected one. */
function withoutFeet(pages: readonly string[], foot: string): { text: string; starts: number[]; wrong: Difference[] } {
  const starts: number[] = [];
  const wrong: Difference[] = [];
  let text = '';
  pages.forEach((page, index) => {
    const bare = squeeze(page);
    const number = `${index + 1} / ${pages.length}`;
    // a browser writes the margins first, and which of the two comes first is its own business.
    const found = [`${number} ${foot}`, `${foot} ${number}`].map(squeeze).find((line) => bare.startsWith(line));
    starts.push(text.length);
    if (found === undefined) {
      const { length } = squeeze(number + foot);
      wrong.push({ section: '', expected: `${foot} ${number}`, shown: bare.slice(0, length), at: text.length });
    }
    text += bare.slice(found?.length ?? 0);
  });
  return { text, starts, wrong };
}

export async function checkPdf(file: Uint8Array, fonts: Fonts): Promise<PdfCheck> {
  const { pages, attachments } = await readPdf(file);
  const [attached, printedJson] = [attachments.get(EVIDENCE), attachments.get(PRINTED)];
  if (attached === undefined || printedJson === undefined) throw new NotADocument('no evidence attached');
  const check = await checkEvidence(parseEvidence(new TextDecoder().decode(attached)));

  const record = Printed.safeParse(parseEvidence(new TextDecoder().decode(printedJson)));
  if (!record.success) throw new NotADocument(`${PRINTED}: ${record.error.issues[0]!.message}`);
  const { length, sha256: digest, printer } = record.data;
  const printed = { pages: file.slice(0, length), printer };
  const intact = sha256(printed.pages) === digest && isSealed(file, printed.pages, attached, printedJson);

  const expected = expectedPage(check, fonts);
  const common = { ...check, pages: pages.length, printed, intact };
  if ('page' in expected) return { ...common, page: expected.page };

  const { text, starts, wrong } = withoutFeet(pages, footOf(check.contents!, words(check.evidence.locale)));
  const pageAt = (at: number) => starts.findLastIndex((start) => start <= at) + 1;
  // the title is in the window of a browser, and nowhere on a page.
  const blocks = blocksOf(expected.html.replace(/<title>[\s\S]*?<\/title>/, ''));
  const found = [...wrong, ...differences(blocks, text)].map((difference) => ({ ...difference, page: pageAt(difference.at) }));
  if (found.length > 0) return { ...common, page: { status: 'text-differs', differences: found } };
  return { ...common, page: { status: intact ? 'same' : 'look-differs' } };
}

/** whether putting the same pages and the same files together again gives this very file. */
function isSealed(file: Uint8Array, printed: Uint8Array, evidence: Uint8Array, printedJson: Uint8Array): boolean {
  try {
    const again = attach(printed, [
      { name: EVIDENCE, data: evidence },
      { name: PRINTED, data: printedJson },
    ]);
    return again.length === file.length && again.every((byte, index) => byte === file[index]);
  } catch {
    return false;
  }
}
