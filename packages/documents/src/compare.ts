// naming what differs between a document and the one its evidence gives. it only
// ever explains a verdict: whether a file is the right one is decided on its bytes.

export interface Block {
  /** the heading it stands under. */
  section: string;
  text: string;
}

export interface Difference {
  section: string;
  expected: string;
  shown: string;
  /** where it starts in the shown text, counted without white space. */
  at: number;
}

const INLINE = new Set(['span', 'code', 'a', 'strong', 'em', 'b', 'i', 'sub', 'sup']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

const unescape = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (match, hex?: string, decimal?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? match;
    const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });

/**
 * the text without what cannot be seen: white space, control characters, marks
 * of direction. accents are put in their one-character form, which is how a pdf
 * gives them back.
 */
export const squeeze = (text: string) => text.normalize('NFC').replace(/[\s\p{Cc}\p{Cf}]+/gu, '');

const after = (html: string, what: string, from: number) => {
  const at = html.indexOf(what, from);
  return at === -1 ? html.length : at + what.length;
};

/**
 * the text of a page, one entry for each cell, paragraph, heading or label, in
 * reading order. one pass from start to end, because the file may be anyone's.
 */
export function blocksOf(html: string): Block[] {
  const blocks: Block[] = [];
  let section = '';
  let text = '';
  let at = 0;
  const close = (heading: boolean) => {
    const clean = unescape(text).replace(/\s+/gu, ' ').trim();
    text = '';
    if (clean === '') return;
    if (heading) section = clean;
    blocks.push({ section, text: clean });
  };
  for (const tag = /<(?:(!--)|[!?]|(\/?)([a-z][a-z0-9]*))/gi; ; tag.lastIndex = at) {
    const found = tag.exec(html);
    text += html.slice(at, found?.index);
    if (found === null) break;
    const [, comment, slash, name = ''] = found;
    const kind = name.toLowerCase();
    // what a script or a style sheet holds is not on the page, and goes with its tag.
    const whole = slash === '' && (kind === 'script' || kind === 'style');
    at = after(html, comment ? '-->' : whole ? `</${kind}>` : '>', found.index);
    if (kind === '' || INLINE.has(kind)) continue;
    close(slash === '/' && /^h[1-3]$/.test(kind));
  }
  close(false);
  return blocks;
}

/** enough characters for a match to mean the two texts are back in step. */
const ANCHOR = 24;

/**
 * walks both texts together, without their white space, and reports each
 * stretch where they part. `shown` is in reading order, wherever it came from.
 */
export function differences(expected: readonly Block[], shown: string): Difference[] {
  const text = squeeze(shown);
  const blocks = expected.map((block) => ({ ...block, bare: squeeze(block.text) }));
  /** the next characters of the expected text, from one block on. */
  const ahead = (index: number) => {
    let found = '';
    for (let at = index; at < blocks.length && found.length < ANCHOR; at += 1) found += blocks[at]!.bare;
    return found.slice(0, ANCHOR);
  };

  const found: Difference[] = [];
  let at = 0;
  let index = 0;
  while (index < blocks.length) {
    const { bare } = blocks[index]!;
    if (text.startsWith(bare, at)) {
      at += bare.length;
      index += 1;
      continue;
    }
    let next = index + 1;
    let resume = -1;
    for (; next < blocks.length; next += 1) {
      resume = text.indexOf(ahead(next), at);
      if (resume !== -1) break;
    }
    const end = resume === -1 ? text.length : resume;
    const parted = expected.slice(index, next);
    found.push({
      section: parted[0]!.section,
      expected: parted.map((block) => block.text).join(' '),
      shown: text.slice(at, end),
      at,
    });
    at = end;
    index = next;
  }
  if (at < text.length) {
    found.push({ section: expected.at(-1)?.section ?? '', expected: '', shown: text.slice(at), at });
  }
  return found;
}
