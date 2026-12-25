import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { printPdf } from '../src/print.js';
import { browserInstalled } from './browser.js';

const page = (body = '') =>
  `<!doctype html><html lang="fr"><head><title>Essai</title></head><body><h1>Essai</h1>${body}</body></html>`;
const DATED = new Date('2026-08-31T09:30:00.000Z');

describe.skipIf(!(await browserInstalled()))('printPdf', () => {
  it('prints the same page to the same bytes, under the date it is given', async () => {
    const [first, second] = [await printPdf(page(), DATED), await printPdf(page(), DATED)];
    expect(Buffer.compare(first.pages, second.pages)).toBe(0);
    expect(first.printer).toBe(second.printer);
    expect(first.printer).toMatch(/^chromium \d+\.\d+\.\d+\.\d+ \w+ \w+$/);
    const text = Buffer.from(first.pages).toString('latin1');
    expect(text.match(/D:\d{14}/g)).toEqual(['D:20260831093000', 'D:20260831093000']);
  });

  it('does not say what machine it was printed on', async () => {
    const text = Buffer.from((await printPdf(page(), DATED)).pages).toString('latin1');
    expect(text).toMatch(/\/Creator \(balise +\)/);
    expect(text).not.toMatch(/Windows|Linux|Macintosh/);
  });

  it('runs no script and asks for nothing', async () => {
    const asked: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      asked.push(request.url);
      response.end();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const there = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const { pages } = await printPdf(
        page(`<img src="${there}/image"><iframe src="${there}/frame"></iframe>
<script src="${there}/script"></script>
<script>document.title = 'Autre'; fetch('${there}/fetch')</script>`),
        DATED,
      );
      expect(asked).toEqual([]);
      expect(Buffer.from(pages).toString('latin1')).toContain('/Title (Essai)');
    } finally {
      server.close();
    }
  });
});
