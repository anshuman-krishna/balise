import { beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser, printPdf } from '@balise/runner';
import { browserInstalled } from '@balise/runner/testing';
import { around, scenarioOf, TestRegister } from '@balise/evidence/testing';
import { DocumentKind, type DocumentEvidence } from '../src/evidence.js';
import { packagedFonts } from '../src/fonts.js';
import { checkPdf, pdfjs, sealPdf, type PrintedPages } from '../src/pdf.js';
import { EVIDENCE_ID, renderDocument } from '../src/render.js';
import type { Fonts } from '../src/style.js';
import { checkHtml, holds, NotADocument } from '../src/verify.js';
import { CONFIG, evidenceOf, summer } from './build.js';

const print = (html: string, evidence: DocumentEvidence) => printPdf(html, new Date(evidence.generatedAt));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe.skipIf(!(await browserInstalled()))('the pdf of a document', () => {
  let fonts: Fonts;
  let register: TestRegister;
  let evidence: DocumentEvidence;
  let html: string;
  let printed: PrintedPages;
  let file: Uint8Array;
  beforeAll(async () => {
    fonts = await packagedFonts();
    register = await summer();
    evidence = await evidenceOf(register, 'annexe');
    html = renderDocument(evidence, fonts);
    printed = await print(html, evidence);
    file = sealPdf(printed, evidence);
  });

  it.each(DocumentKind.options.flatMap((kind) => [[kind, 'fr'] as const, [kind, 'en'] as const]))(
    'holds, from the file alone: %s, %s',
    async (kind, locale) => {
      const own = await evidenceOf(register, kind, { locale });
      const result = await checkPdf(sealPdf(await print(renderDocument(own, fonts), own), own), fonts);
      expect(result.page).toEqual({ status: 'same' });
      expect(holds(result)).toBe(true);
      expect(result.evidence).toEqual(own);
    },
  );

  it('prints to the same bytes again, and names the browser and nothing of the machine', async () => {
    const again = await print(html, evidence);
    expect(again.printer).toBe(printed.printer);
    expect(hex(again.pages) === hex(printed.pages)).toBe(true);
    const text = Buffer.from(file).toString('latin1');
    expect(text).toMatch(/\/Creator \(balise +\)/);
    expect(text).toContain('/CreationDate (D:20260831093000');
  });

  it('is caught wherever one byte of it is changed', async () => {
    expect(holds(await checkPdf(file.slice(), fonts))).toBe(true);
    const step = Math.floor(file.length / 60);
    const missed: number[] = [];
    for (let at = 7; at < file.length; at += step) {
      const altered = file.slice();
      altered[at]! ^= 1;
      const held = await checkPdf(altered, fonts).then(holds, (error: unknown) => {
        if (!(error instanceof NotADocument)) throw error;
        return false;
      });
      if (held) missed.push(at);
    }
    expect(missed).toEqual([]);
  });

  it('names the page and the section of a figure changed before it was printed', async () => {
    const forged = html.replace('932 ko ± 1,0 ko', '612 ko ± 1,0 ko');
    expect(forged).not.toBe(html);
    const result = await checkPdf(sealPdf(await print(forged, evidence), evidence), fonts);
    expect(result.intact).toBe(true);
    expect(holds(result)).toBe(false);
    expect(result.page).toMatchObject({
      status: 'text-differs',
      differences: [
        { section: 'Accueil mobile-4g, cache vide', expected: '932 ko ± 1,0 ko', shown: '612ko±1,0ko', page: 2 },
      ],
    });
  });

  it('needs the same browser to tell that something was painted over, and has the pages to compare', async () => {
    const forged = html.replace('</main>', '<div style="position:absolute;top:0;background:#fff;height:90px;width:100%"></div></main>');
    const result = await checkPdf(sealPdf(await print(forged, evidence), evidence), fonts);
    // every word is there, under a white square: the text alone says nothing.
    expect(result.page.status).toBe('same');
    expect(result.printed.printer).toBe(printed.printer);
    expect(hex(result.printed.pages) === hex(printed.pages)).toBe(false);
  });

  it('is refused without its evidence', async () => {
    await expect(checkPdf(printed.pages, fonts)).rejects.toThrow(NotADocument);
    await expect(checkPdf(Buffer.from('%PDF-1.4 and nothing else'), fonts)).rejects.toThrow(NotADocument);
  });

  describe('read out loud', () => {
    interface Tag {
      role?: string;
      alt?: string;
      lang?: string;
      children?: Tag[];
    }
    const all = (tag: Tag): Tag[] => [tag, ...(tag.children ?? []).flatMap(all)];
    const open = async (own: DocumentEvidence) => {
      const { getDocument } = await pdfjs();
      return getDocument({ data: sealPdf(await print(renderDocument(own, fonts), own), own), verbosity: 0 });
    };

    it('marks the criteria as french in an english document', async () => {
      const loading = await open(await evidenceOf(register, 'declaration', { locale: 'en' }));
      const document = await loading.promise;
      const { info } = (await document.getMetadata()) as { info: Record<string, unknown> };
      expect(info).toMatchObject({ Language: 'en', Title: 'Ecodesign declaration, Démarches en ligne' });
      const spoken = new Map<string, number>();
      for (let number = 1; number <= document.numPages; number += 1) {
        for (const { lang } of all((await (await document.getPage(number)).getStructTree()) as Tag)) {
          if (lang !== undefined) spoken.set(lang, (spoken.get(lang) ?? 0) + 1);
        }
      }
      await loading.destroy();
      // nine themes, one gap and the seventy-eight criteria.
      expect(spoken.get('fr')).toBeGreaterThanOrEqual(9 + 1 + 78);
    });

    it('has a language, a title, headings in order, named drawings and tables with headers', async () => {
      const loading = await open(await evidenceOf(register, 'rapport'));
      const document = await loading.promise;

      const { info } = (await document.getMetadata()) as { info: Record<string, unknown> };
      expect(info).toMatchObject({ Language: 'fr', Title: 'Rapport d’exécution, Démarches en ligne' });
      expect(Object.fromEntries((await document.getMarkInfo()) as unknown as Map<string, unknown>)).toMatchObject({ Marked: true });
      expect((await document.getViewerPreferences())?.get('DisplayDocTitle')).toBe(true);

      const tags: Tag[] = [];
      for (let number = 1; number <= document.numPages; number += 1) {
        tags.push(...all((await (await document.getPage(number)).getStructTree()) as Tag));
      }
      await loading.destroy();

      const levels = tags.flatMap(({ role }) => (/^H\d$/.test(role ?? '') ? [Number(role!.slice(1))] : []));
      expect(levels[0]).toBe(1);
      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      expect(levels.every((level, index) => index === 0 || level <= levels[index - 1]! + 1)).toBe(true);

      const drawings = tags.filter(({ role }) => role === 'Figure');
      expect(drawings.map(({ alt }) => alt)).toEqual([
        expect.stringMatching(/^22 séances, du 1er août 2026 .* au 1er août 2026 .*, seuil 850\sko\s: La page d'accueil ne dépasse pas 850 ko/),
        expect.stringContaining('estimation de'),
        expect.stringContaining('estimation de'),
      ]);

      const rows = tags.filter(({ role }) => role === 'TR').map((row) => (row.children ?? []).map(({ role }) => role));
      expect(rows.length).toBeGreaterThan(20);
      // a row of headers, or a row that begins with its own.
      expect(rows.filter(([first]) => first !== 'TH')).toEqual([]);
    });
  });

  describe('with markup and line separators in the name and the address of a page', () => {
    const LABEL = 'Accueil </script><!-- \u2028 <b onclick=x>gras</b> \u2029 ]]> &lt; e\u0301te\u0301';
    const PATH = '/</script><!--\u2028?q="><script>alert(1)</script>';
    const config = CONFIG.replace('path: /accueil\n    label: Accueil', `path: '${PATH}'\n    label: '${LABEL}'`);

    let own: DocumentEvidence;
    beforeAll(async () => {
      const other = new TestRegister();
      const scenario = { ...scenarioOf('accueil'), label: LABEL, route: PATH, url: `https://sevre-et-loire.example${PATH}` };
      for (const place of [0, 1]) {
        await other.measured(scenario, around(842_000).map((run) => ({ ...run, thirdPartyBytes: 1_000 * place })));
      }
      own = await evidenceOf(other, 'annexe', { config });
    });

    it('stays one page with one block of evidence, in html', async () => {
      const page = renderDocument(own, fonts);
      expect(config).toContain(LABEL);
      expect(page.match(/<script/g)).toHaveLength(1);
      expect(page.match(/<!--/g)).toBeNull();
      const result = await checkHtml(page, fonts);
      expect(holds(result)).toBe(true);
      expect(result.evidence).toEqual(own);

      // and to a browser, which is who else reads it.
      const browser = await launchBrowser();
      try {
        const tab = await browser.newPage();
        const asked: string[] = [];
        tab.on('request', (request) => asked.push(request.url()));
        await tab.setContent(page);
        expect(await tab.evaluate('document.scripts.length')).toBe(1);
        const inside = await tab.evaluate(`document.getElementById('${EVIDENCE_ID}').textContent`);
        expect(JSON.parse(inside as string)).toEqual(own);
        expect(await tab.evaluate(`document.querySelector('h3').textContent`)).toContain(LABEL);
        expect(await tab.evaluate(`document.querySelectorAll('main b, main script, main [onclick]').length`)).toBe(0);
        expect(asked.filter((url) => !url.startsWith('data:'))).toEqual([]);
      } finally {
        await browser.close();
      }
    });

    it('holds as a pdf', async () => {
      const result = await checkPdf(sealPdf(await print(renderDocument(own, fonts), own), own), fonts);
      expect(result.page).toEqual({ status: 'same' });
      expect(holds(result)).toBe(true);
      expect(result.evidence).toEqual(own);
    });
  });
});
