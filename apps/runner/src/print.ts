import { launchBrowser, type BrowserOptions } from './browser.js';

const DATES = /\/(CreationDate|ModDate) \(D:\d{14}/g;
const CREATOR = /(\/Creator \()((?:[^()\\]|\\.)*)\)/;

export interface PrintedPages {
  pages: Uint8Array;
  /** the browser build and the platform. the same one prints the same page to the same bytes. */
  printer: string;
}

/**
 * prints a page that is whole in itself: its scripts do not run and nothing is
 * fetched. the browser writes its own clock and the author's operating system
 * into the file. the date becomes the one given here, and the system goes.
 */
export async function printPdf(html: string, dated: Date, options: BrowserOptions = {}): Promise<PrintedPages> {
  const browser = await launchBrowser(options);
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: 'block' });
    // offline alone lets the first request of a frame from another origin through.
    await context.route('**', (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(html);
    await page.evaluate('document.fonts.ready.then(() => undefined)');
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
    const at = dated.toISOString().replace(/\D/g, '').slice(0, 14);
    const text = pdf
      .toString('latin1')
      .replace(DATES, `/$1 (D:${at}`)
      // to the same length, because the offsets of everything after it are written down.
      .replace(CREATOR, (_, key: string, name: string) => `${key}${'balise'.padEnd(name.length)})`);
    return {
      pages: Buffer.from(text, 'latin1'),
      printer: `chromium ${browser.version()} ${process.platform} ${process.arch}`,
    };
  } finally {
    await browser.close();
  }
}
