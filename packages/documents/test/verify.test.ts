import { beforeAll, describe, expect, it } from 'vitest';
import type { SealedEntry } from '@balise/schemas';
import { TestRegister } from '@balise/evidence/testing';
import { TEMPLATE, type DocumentEvidence } from '../src/evidence.js';
import { renderDocument } from '../src/render.js';
import { checkHtml, continues, holds, NotADocument, verdictOf } from '../src/verify.js';
import { quotedSessions, readContents } from '../src/contents.js';
import { evidenceOf, rewrite, summer } from './build.js';

const FONTS = { archivo: 'QQ==', publicSans: 'UA==', martianMono: 'TQ==' };

let register: TestRegister;
let evidence: DocumentEvidence;
let html: string;
beforeAll(async () => {
  register = await summer();
  evidence = await evidenceOf(register, 'annexe');
  html = renderDocument(evidence, FONTS);
});

const check = (file: string) => checkHtml(file, FONTS);
/** the document with one piece of it replaced, which has to be there. */
const forge = (before: string | RegExp, after: string) => {
  const forged = html.replace(before, after);
  expect(forged).not.toBe(html);
  return check(forged);
};
/** the page drawn again from evidence someone altered, as a careful forger would. */
const redraw = (change: (copy: DocumentEvidence) => void) => {
  const copy = structuredClone(evidence);
  change(copy);
  return check(renderDocument(copy, FONTS));
};
const runOf = (copy: DocumentEvidence, sequence: number) =>
  (copy.entries[sequence]!.payload as { runs: { values: { metricId: string; value: number }[]; capture: string }[] }).runs[0]!;

describe('a document nobody touched', () => {
  it('holds, in the three kinds and both languages, from the file alone', async () => {
    for (const kind of ['annexe', 'rapport', 'declaration'] as const) {
      for (const locale of ['fr', 'en'] as const) {
        const file = renderDocument(await evidenceOf(register, kind, { locale }), FONTS);
        const result = await check(file);
        expect(holds(result), `${kind} ${locale}`).toBe(true);
        expect(result.register).toMatchObject({ entries: 29, captures: 10, metrics: 60, findings: [] });
      }
    }
  });
});

describe('a document someone altered', () => {
  it('says which figure was changed on the page, and what it should be', async () => {
    const result = await forge('932 ko ± 1,0 ko', '612 ko ± 1,0 ko');
    expect(holds(result)).toBe(false);
    expect(result.page).toMatchObject({
      status: 'text-differs',
      differences: [{ section: 'Accueil mobile-4g, cache vide', expected: '932 ko ± 1,0 ko', shown: '612ko±1,0ko' }],
    });
  });

  it('catches a figure changed in the evidence and drawn again', async () => {
    const result = await redraw((copy) => {
      runOf(copy, 28).values.find((value) => value.metricId === 'transferred_bytes')!.value = 612_000;
    });
    // the page now agrees with its evidence. the evidence no longer agrees with itself.
    expect(result.page.status).toBe('same');
    expect(holds(result)).toBe(false);
    expect(result.register.findings).toEqual([
      { check: 'chain', sequence: 28, reason: 'payload-hash-mismatch' },
      expect.objectContaining({ check: 'metric', sequence: 28, run: 1, recorded: 612_000, recomputed: 931_000 }),
    ]);
  });

  it('catches a capture changed to match', async () => {
    const digest = runOf(evidence, 28).capture;
    const result = await redraw((copy) => {
      (copy.captures[digest] as { resources: { transferredBytes: number }[] }).resources[0]!.transferredBytes = 612_000;
    });
    expect(result.register.findings).toEqual([{ check: 'capture-altered', sequence: 28, run: 1, digest }]);
    expect(result.page.status).toBe('not-drawn');
    expect(holds(result)).toBe(false);
  });

  it('catches a measurement whose content was taken out', async () => {
    const result = await redraw((copy) => {
      delete copy.entries[28]!.payload;
      // the session before it takes its place, with captures that are all in order.
      const captures = quotedSessions(readContents(copy)).flatMap(({ value }) => value.runs.map((run) => run.capture));
      copy.captures = Object.fromEntries(captures.map((digest) => [digest, register.captures.get(digest)]));
    });
    expect(result.register.findings).toEqual([]);
    expect(result.page.status).toBe('same');
    expect(result.findings).toEqual([{ check: 'withheld', sequence: 28, kind: 'run', refId: 'accueil' }]);
    expect(holds(result)).toBe(false);
  });

  it.each([
    ['a warning hidden by the style sheet', '.notices li {', '.notices { display: none } .notices li {'],
    ['a figure painted over', '</main>', '<div style="position:absolute;top:0;background:#fff;height:90px;width:100%"></div></main>'],
    ['one letter of an address nobody sees', "default-src 'none'", "default-src 'self'"],
  ])('catches %s', async (_what, before, after) => {
    const result = await forge(before.replaceAll("'", '&#x27;'), after.replaceAll("'", '&#x27;'));
    expect(result.page).toEqual({ status: 'look-differs' });
    expect(holds(result)).toBe(false);
  });

  it('catches a date moved before the measurements it quotes', async () => {
    const result = await redraw((copy) => {
      copy.generatedAt = '2026-08-01T05:00:00.000Z';
    });
    expect(result.findings).toContainEqual(expect.objectContaining({ check: 'dated-before' }));
  });

  it('refuses a file with no evidence, with two, or with something else in its place', async () => {
    const script = /<script type="application\/json" id="balise-evidence">[\s\S]*<\/script>/;
    await expect(check(html.replace(script, ''))).rejects.toThrow(NotADocument);
    await expect(check(html.replace('</body>', () => `${script.exec(html)![0]}</body>`))).rejects.toThrow(/twice/);
    await expect(check(html.replace('"balise-evidence/1"', '"balise-evidence/2"'))).rejects.toThrow(/format/);
    await expect(check(html.replace('"locale":"fr"', '"locale":"fr","note":"signé"'))).rejects.toThrow(/note/);
  });

  it('checks the evidence of another version, and says it cannot draw its page', async () => {
    const result = await redraw((copy) => {
      copy.template = TEMPLATE + 1;
    });
    expect(result.page).toEqual({ status: 'other-template', template: TEMPLATE + 1 });
    expect(result.register.findings).toEqual([]);
    expect(holds(result)).toBe(false);
    expect(verdictOf(result)).toBe('undecided');
  });
});

describe('a register rewritten from start to end', () => {
  let rewritten: DocumentEvidence;
  beforeAll(async () => {
    const other = new TestRegister();
    // the mistaken session never happened, and every hash after it was made again.
    await rewrite((await register.entries()).filter((entry) => entry.sequence !== 22), other.store);
    rewritten = await evidenceOf(Object.assign(other, { captures: register.captures }), 'annexe');
  });

  it('holds when it is looked at alone, which the document says of itself', async () => {
    const file = renderDocument(rewritten, FONTS);
    expect(holds(await check(file))).toBe(true);
    expect(file).toContain('un registre réécrit du début à la fin avant la remise du document');
  });

  it('is caught by any earlier document, at the entry where the two part', () => {
    expect(continues(rewritten.entries, evidence.entries)).toEqual({ status: 'rewritten', sequence: 22 });
  });
});

describe('continues', () => {
  const chain = (...hashes: string[]) => hashes.map((entryHash, sequence) => ({ entryHash, sequence })) as SealedEntry[];

  it('lets a register grow', () => {
    expect(continues(chain('a', 'b', 'c'), chain('a', 'b'))).toEqual({ status: 'continues', added: 1 });
  });

  it('says when entries are gone', () => {
    expect(continues(chain('a'), chain('a', 'b', 'c'))).toEqual({ status: 'shorter', missing: 2 });
  });
});
