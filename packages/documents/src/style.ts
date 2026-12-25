import { fill } from '@balise/i18n';
import type { Contents } from './contents.js';
import { digestOf } from './evidence.js';
import type { Words } from './words.js';

/** the three faces, as base64 woff2, latin only. */
export interface Fonts {
  archivo: string;
  publicSans: string;
  martianMono: string;
}

// letters are set as they are written: ligatures, capitals made by the style
// sheet and hyphens would each put in the pdf a text the evidence does not give.
const SHEET = `
:root { --ink: #15181b; --soft: #5a6169; --line: rgba(21, 24, 27, .18); --breach: #b3312c; --caution: #9e5f14; --conforme: #3e7a5e }
* { box-sizing: border-box; margin: 0; padding: 0 }
html { background: #fff; -webkit-text-size-adjust: 100% }
body { max-width: 178mm; margin: 0 auto; color: var(--ink); font: 400 9.4pt/1.55 'Public Sans', sans-serif; font-variant-ligatures: none; hyphens: manual; overflow-wrap: break-word }
h1, h2, h3, .party { font-family: 'Archivo', sans-serif }
h1 { margin-top: 3mm; font-size: 23pt; font-weight: 700; line-height: 1.15; letter-spacing: -.01em }
h2 { margin: 9mm 0 2.6mm; font-size: 13.5pt; font-weight: 650; line-height: 1.25; break-after: avoid }
h3 { margin: 6mm 0 1mm; font-size: 10.6pt; font-weight: 650; line-height: 1.35; break-after: avoid }
h2 + p, h3 + p { break-after: avoid }
p, li { break-inside: avoid }
p + p { margin-top: 1.6mm }
ul { list-style: none }
.mono, .figure, .facts dt, .facts dd, thead th { font-family: 'Martian Mono', monospace }
.mono { font-size: 7.4pt; line-height: 1.65 }
.soft { color: var(--soft) }
.nowrap { white-space: nowrap }
.note { max-width: 166mm; margin-top: 1.6mm; color: var(--soft); font-size: 8.4pt }
.note.mono { font-size: 7.4pt }
.masthead { display: flex; justify-content: space-between; gap: 8mm; padding-bottom: 4mm; border-bottom: .6mm solid var(--ink) }
.masthead p + p { margin-top: 0 }
.party { font-size: 11.5pt; font-weight: 700 }
.references { flex: none; max-width: 96mm; text-align: right }
.kind { margin-top: 9mm; color: var(--soft) }
.lede { max-width: 140mm; margin-top: 4mm; color: var(--soft); font-size: 10.4pt }
.status { margin-top: 5mm; font-weight: 650 }
.facts { display: grid; grid-template-columns: repeat(4, 1fr); margin-top: 7mm; border-top: .3mm solid var(--ink); border-bottom: .2mm solid var(--line) }
.facts > div { padding: 3mm 3mm 3.4mm; border-left: .2mm solid var(--line) }
.facts > div:first-child { padding-left: 0; border-left: 0 }
.facts dt { color: var(--soft); font-size: 6.6pt }
.facts dd { font-size: 10.6pt; letter-spacing: -.02em; line-height: 1.4 }
.facts dt + dd { margin-top: 1mm }
.facts .detail { margin-top: .6mm; color: var(--soft); font-size: 6.8pt; letter-spacing: 0 }
.notices li { padding: 1.5mm 0; border-top: .2mm solid var(--line) }
.command, p + .command { margin: 2.4mm 0; padding: 1.4mm 3mm; border-left: .6mm solid var(--ink); background: rgba(21, 24, 27, .04) }
.pairs { margin-top: 3mm; border-top: .2mm solid var(--line) }
.pairs > div { display: grid; grid-template-columns: 54mm 1fr; padding: 1.4mm 0; border-bottom: .2mm solid var(--line); break-inside: avoid }
.pairs:not(.numbered) { break-inside: avoid }
.pairs + p { margin-top: 3mm }
.numbered > div { grid-template-columns: 11mm 1fr }
.pairs dt { color: var(--soft); font-size: 8.6pt }
.numbered dt { font: 7.4pt/2 'Martian Mono', monospace }
.pairs dd, .anywhere { overflow-wrap: anywhere }
.scroll { margin-top: 3mm; overflow-x: auto }
table { width: 100%; border-collapse: collapse; font-size: 8.6pt; line-height: 1.45 }
thead { display: table-row-group }
th { font-weight: 400; text-align: left }
thead th { padding: 0 2.5mm 1.4mm 0; border-bottom: .3mm solid var(--ink); color: var(--soft); font-size: 6.4pt; line-height: 1.4; vertical-align: bottom }
td, tbody th { padding: 1.3mm 2.5mm 1.3mm 0; border-bottom: .2mm solid var(--line); vertical-align: top }
tbody .figure { font-size: 7.4pt; line-height: 1.7 }
th.figure, td.figure { text-align: right }
th:last-child, td:last-child { padding-right: 0 }
tr, .drawn, .whole, table:not(:has(tr:nth-child(7))) { break-inside: avoid }
svg { display: block; max-width: 100%; overflow: visible }
.fills { position: absolute }
.tick text { font: 6pt 'Martian Mono', monospace }
.drawn { margin-top: 3mm }
.model { margin-top: 3mm }
.model li { padding-left: 4mm; text-indent: -4mm }
.met { color: var(--conforme) }
.exceeded { color: var(--breach) }
.uncertain { color: var(--caution) }
@media screen {
  body { max-width: 860px; padding: 40px 32px 80px; font-size: 15px }
  h1 { font-size: 34px } h2 { font-size: 21px } h3 { font-size: 16px }
  .lede { font-size: 16.5px } .note, table { font-size: 13.5px }
  .mono { font-size: 11.5px } thead th, .facts dt { font-size: 10.5px } tbody .figure, .facts .detail { font-size: 11.5px }
  .facts dd { font-size: 17px } .pairs dt { font-size: 13.5px } .numbered dt { font-size: 11.5px } .tick text { font-size: 8px }
  .scroll:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px }
}
@media screen and (max-width: 640px) {
  body { padding: 24px 18px 56px }
  h1 { font-size: 27px }
  .masthead { flex-direction: column; gap: 10px } .references { max-width: none; text-align: left }
  .facts { grid-template-columns: 1fr 1fr } .facts > div { padding-left: 0; border-left: 0 }
  .pairs:not(.numbered) > div { grid-template-columns: 1fr } .tick text { font-size: 13px }
  .scroll table { min-width: 620px } .scroll svg { max-width: none }
}`;

const face = (family: string, data: string) =>
  `@font-face { font-family: '${family}'; font-weight: 100 900; src: url(data:font/woff2;base64,${data}) format('woff2') }`;

/** the line at the foot of each printed page, before its number. */
export function footOf({ evidence, dossier }: Contents, { t }: Words): string {
  const head = evidence.entries.at(-1)!.entryHash;
  const line = fill(t.footer, { evidence: digestOf(evidence).slice(0, 16), head: head.slice(0, 16) });
  return dossier.example ? fill(t.footerExample, { footer: line }) : line;
}

export function styleOf(fonts: Fonts, foot: string): string {
  const margin = `font: 6.2pt 'Martian Mono', monospace; color: #5a6169`;
  return [
    face('Archivo', fonts.archivo),
    face('Public Sans', fonts.publicSans),
    face('Martian Mono', fonts.martianMono),
    `@page { size: A4; margin: 17mm 16mm 19mm; @bottom-left { content: "${foot}"; ${margin} } @bottom-right { content: counter(page) " / " counter(pages); ${margin} } }`,
    SHEET.trim(),
  ].join('\n');
}
