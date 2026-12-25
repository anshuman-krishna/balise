import { describe, expect, it } from 'vitest';
import { catalogs, fill, fillCount, fillParts } from '../src/index.js';

function flatten(value: unknown, path: string[] = []): Array<[string, string]> {
  if (typeof value === 'string') {
    return [[path.join('.'), value]];
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => flatten(child, [...path, key]));
  }
  return [];
}

describe('catalogs', () => {
  it('fr and en expose exactly the same keys', () => {
    const enKeys = flatten(catalogs.en).map(([key]) => key);
    const frKeys = flatten(catalogs.fr).map(([key]) => key);
    expect(frKeys).toEqual(enKeys);
  });

  it('no string in any catalog contains an em dash', () => {
    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const [key, text] of flatten(catalog)) {
        expect(text.includes('—'), `${locale}:${key} contains an em dash`).toBe(false);
      }
    }
  });

  it('french is set with the apostrophe of print, but for commands and code', () => {
    for (const [key, text] of flatten(catalogs.fr)) {
      expect(text.replace(/`[^`]*`/g, ''), `fr:${key}`).not.toMatch(/\p{L}'/u);
    }
  });

  it('no string uses banned marketing vocabulary', () => {
    const banned = [/sustainab/i, /eco-friendly/i, /\bgreen\b/i, /planet/i, /seamless/i, /empower/i];
    // the green web foundation is the named source of the hosting dataset
    // (operating manual section 10); a data source citation is not marketing
    // vocabulary, so the exact proper noun is exempt
    const properNouns = [/Green Web Foundation/g];
    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const [key, text] of flatten(catalog)) {
        const scanned = properNouns.reduce((acc, noun) => acc.replace(noun, ''), text);
        for (const pattern of banned) {
          expect(pattern.test(scanned), `${locale}:${key} matches ${pattern}`).toBe(false);
        }
      }
    }
  });

  it('fill substitutes named placeholders and leaves unknown ones visible', () => {
    expect(fill('Continuous since {date} · {runs} runs retained', { date: '03 Mar', runs: '4 812' })).toBe(
      'Continuous since 03 Mar · 4 812 runs retained',
    );
    expect(fill('{missing} stays', {})).toBe('{missing} stays');
  });
});

describe('fillCount', () => {
  const sessions = { one: '{count} séance sur {all}', other: '{count} séances sur {all}' };

  it.each([
    ['fr', 0, '0 séance sur 20'],
    ['fr', 1, '1 séance sur 20'],
    ['fr', 2, '2 séances sur 20'],
    ['en', 0, '0 séances sur 20'],
    ['en', 1, '1 séance sur 20'],
  ] as const)('takes the form %s uses for %s', (locale, count, expected) => {
    expect(fillCount(locale, sessions, count, { all: 20 })).toBe(expected);
  });
});

describe('fillParts', () => {
  it('keeps each substitution addressable and the prose between them intact', () => {
    const parts = fillParts('{bundle} gained {amount}.', {
      bundle: { text: 'app.b81c.js', token: true },
      amount: { text: '184 KB', measure: true },
    });
    expect(parts).toEqual([
      { text: 'app.b81c.js', token: true },
      { text: ' gained ' },
      { text: '184 KB', measure: true },
      { text: '.' },
    ]);
  });

  it('accepts a plain value and leaves an unknown placeholder in place', () => {
    expect(fillParts('{count} modules, {nope}', { count: 3 })).toEqual([
      { text: '3' },
      { text: ' modules, {nope}' },
    ]);
  });

  it('handles a template that is only a placeholder', () => {
    expect(fillParts('{x}', { x: 'y' })).toEqual([{ text: 'y' }]);
  });
});
