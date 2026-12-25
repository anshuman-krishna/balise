import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { catalogs, fill, locales, type Catalog, type Locale } from '@balise/i18n';
import { day, readFilled, text } from '../src/filled-in.js';

const FILE = 'fiche.yml';

function written(source: string): unknown {
  const result = readFilled(source, FILE, z.unknown(), 'en');
  if (result.status !== 'ok') throw new Error(JSON.stringify(result.issues));
  return result.value;
}

function issues(source: string, schema: z.ZodType = z.unknown(), locale: Locale = 'en') {
  const result = readFilled(source, FILE, schema, locale);
  return result.status === 'ok' ? [] : result.issues;
}

describe('what a file says', () => {
  it('is text to the letter: a clause numbered 12.30 is not 12.3', () => {
    expect(written('clause: 12.30\n1.10: conforme\nexample: true')).toEqual({
      clause: '12.30',
      '1.10': 'conforme',
      example: 'true',
    });
  });

  it('ends where a comment begins, apostrophe or not', () => {
    expect(written("text: L'accueil pèse moins de 900 ko  # signé en mars")).toEqual({
      text: "L'accueil pèse moins de 900 ko",
    });
    expect(written('anchor: "#fragment"\nplain: a#b')).toEqual({ anchor: '#fragment', plain: 'a#b' });
  });

  it('nests in blocks and in brackets', () => {
    expect(written('budgets:\n  - scope: /demarches/*\n    bytes: { warn: 860KB, fail: 900KB }\n  - scope: service')).toEqual({
      budgets: [{ scope: '/demarches/*', bytes: { warn: '860KB', fail: '900KB' } }, { scope: 'service' }],
    });
  });

  it('can run over several lines', () => {
    expect(written('text: >-\n  deux lignes\n  de texte\nnext: x')).toEqual({ text: 'deux lignes de texte', next: 'x' });
  });

  it('is nothing where nothing is written, in every way yaml has of writing nothing', () => {
    expect(written('a:\nb: ~\nc: null\nd: "null"')).toEqual({ a: '', b: '', c: '', d: 'null' });
  });

  it('is the same with the line ends and the byte order mark of windows', () => {
    expect(written('\ufeffversion: 1\r\nservice: x\r\n')).toEqual({ version: '1', service: 'x' });
  });

  it('is known by its line, down to the closest thing that was written', () => {
    const result = readFilled('version: 1\nbudgets:\n  - scope: /a\n    bytes:\n      fail: 1KB', FILE, z.unknown(), 'en');
    if (result.status !== 'ok') throw new Error('expected a file that reads');
    expect(result.lineOf(['budgets', 0, 'scope'])).toBe(3);
    expect(result.lineOf(['budgets', 0, 'bytes', 'fail'])).toBe(5);
    expect(result.lineOf(['budgets', 0, 'bytes', 'warn'])).toBe(4);
    expect(result.lineOf(['nothing'])).toBe(1);
  });
});

describe('what cannot be read', () => {
  const deep = Array.from({ length: 12 }, (_, level) => `${' '.repeat(level)}a:`).join('\n');
  const CASES: [string, string, number, keyof Catalog['files']['syntax'], string?][] = [
    ['a tab for indentation', 'a:\n\tb: 1', 2, 'tabs'],
    ['a second document', 'a: 1\n---\nb: 2', 2, 'documents'],
    ['a key written twice', 'a: 1\nb: 2\na: 3', 3, 'twice', 'a'],
    ['a key written twice between brackets', 'a: { b: 1, b: 2 }', 1, 'twice', 'b'],
    ['a colon in a text that has no quotes', 'text: Engagement : moins de 900 ko', 1, 'colon'],
    ['a line indented under a value', 'a: 1\n    b: 2', 1, 'colon'],
    ['a quote that is never closed', "name: 'pas fermé", 1, 'missing'],
    ['a line that is no key', 'a: 1\nnonsense', 2, 'missing'],
    ['an indentation that follows no other', 'a:\n  b: 1\n c: 2', 3, 'indent'],
    ['a bracket that is never closed', 'a: { b: 1', 1, 'indent'],
    ['a text that begins with a sign', 'by: @camille', 1, 'quotes'],
    ['text after a closed quote', 'name: "a" b', 1, 'trailing'],
    ['text after a closed bracket', 'a: [1, 2] b', 1, 'trailing'],
    ['an anchor', 'a: &x 1', 1, 'anchors'],
    ['an alias', 'a: *x', 1, 'anchors'],
    ['a type tag', 'a: !!str 1', 1, 'tags'],
    ['a merge key', 'a:\n  <<: b', 2, 'key'],
    ['a key that is not a plain word', 'check:\n  __proto__: { block_merge_on: never }', 2, 'key'],
    ['brackets nested without end', `a: ${'['.repeat(100_000)}`, 1, 'other'],
    ['blocks nested further than any of these files', deep, 10, 'other'],
  ];

  it.each(CASES)('is refused with its line: %s', (_, source, line, problem, near = '') => {
    for (const locale of locales) {
      const message = fill(catalogs[locale].files.syntax[problem], { near });
      expect(issues(source, z.unknown(), locale)).toEqual([{ line, message }]);
    }
  });
});

describe('what does not fit', () => {
  const Sheet = z.strictObject({
    name: text,
    on: day.optional(),
    at: z.url().optional(),
    pages: z.array(text).min(1).optional(),
    size: z.strictObject({ width: text }).optional(),
    kind: z.enum(['annexe', 'rapport']).optional(),
  });

  it.each([
    ['', 1, 'fiche.yml is empty'],
    ['bonjour', 1, 'fiche.yml takes keys, each with its value'],
    ['on: 2026-12-31', 1, '`name` is missing'],
    ['name:', 1, '`name` is empty'],
    ['name: [a]', 1, '`name` takes a text'],
    ['name: a\non: 31/12/2026', 2, '`on` does not take `31/12/2026`: a date is written 2026-12-31'],
    ['name: a\nat: exemple.fr', 2, '`at` does not take `exemple.fr`: an address begins with http:// or https://'],
    ['name: a\npages: accueil', 2, '`pages` takes a list'],
    ['name: a\npages: []', 2, '`pages` is empty'],
    ['name: a\npages:\n  - accueil\n  -', 4, '`pages` is empty'],
    ['name: a\nsize: 3', 2, '`size` takes keys, each with its value'],
    ['name: a\nsize: { width: }', 2, '`size.width` is empty'],
    ['name: a\nkind: devis', 2, '`kind` does not take `devis`. choose from: annexe, rapport'],
    ['name: a\nkind: [annexe]', 2, '`kind` takes a text'],
    ['name: a\nnmae: b', 2, 'fiche.yml does not know `nmae`. choose from: name, on, at, pages, size, kind'],
    ['name: a\nsize: { widht: 1, width: 1 }', 2, '`size` does not know `widht`. choose from: width'],
  ])('%j is said on line %i', (source, line, message) => {
    expect(issues(source, Sheet)).toEqual([{ line, message }]);
  });

  it('is said all at once, in the order of the file, in the language of whoever reads it', () => {
    expect(issues('kind: devis\non: demain\nname: ~', Sheet, 'fr')).toEqual([
      { line: 1, message: '`kind` n’accepte pas `devis`. au choix : annexe, rapport' },
      { line: 2, message: '`on` n’accepte pas `demain` : une date s’écrit 2026-12-31' },
      { line: 3, message: '`name` est vide' },
    ]);
  });
});
