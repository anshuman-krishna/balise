import { renderToStaticMarkup } from 'react-dom/server';
import { Annexe } from './annexe.js';
import { readContents } from './contents.js';
import { Declaration } from './declaration.js';
import { Fills } from './drawings.js';
import type { DocumentEvidence } from './evidence.js';
import { Rapport } from './rapport.js';
import { footOf, styleOf, type Fonts } from './style.js';
import { words as wordsIn } from './words.js';

export const EVIDENCE_ID = 'balise-evidence';

/** nothing is fetched and nothing runs: the file is the same wherever it is opened. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; font-src data:";

const BODIES = { annexe: Annexe, rapport: Rapport, declaration: Declaration };

/**
 * the whole document, one file with its fonts and its evidence inside. a pure
 * function of the evidence: verification draws it again and compares.
 */
export function renderDocument(evidence: DocumentEvidence, fonts: Fonts): string {
  const words = wordsIn(evidence.locale);
  const contents = readContents(evidence);
  const Body = BODIES[evidence.kind];
  const body = keepSigns(renderToStaticMarkup(<Body contents={contents} words={words} />));
  const page = renderToStaticMarkup(
    <html lang={evidence.locale}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="Content-Security-Policy" content={POLICY} />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${words.t.kinds[evidence.kind]}, ${contents.config.service}`}</title>
        <style dangerouslySetInnerHTML={{ __html: styleOf(fonts, footOf(contents, words)) }} />
      </head>
      <body>
        <Fills />
        <main dangerouslySetInnerHTML={{ __html: body }} />
        <script type="application/json" id={EVIDENCE_ID} dangerouslySetInnerHTML={{ __html: inScript(evidence) }} />
      </body>
    </html>,
  );
  return `<!doctype html>\n${page}\n`;
}

/** french puts a space before these signs, and no line may begin with one of them. */
const keepSigns = (markup: string) => markup.replace(/ (?=[:;?!%»])/g, '\u00a0').replaceAll('« ', '«\u00a0');

/** json that cannot end the script element it sits in. it reads back as the same value. */
const inScript = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
