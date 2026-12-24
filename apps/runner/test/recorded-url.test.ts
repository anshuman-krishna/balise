import { describe, expect, it } from 'vitest';
import { recordedUrl } from '../src/recorded-url.js';

describe('recordedUrl', () => {
  it.each([
    ['https://exemple.fr/app.js', 'https://exemple.fr/app.js'],
    ['https://exemple.fr/app.js?v=3&token=abc', 'https://exemple.fr/app.js?'],
    ['https://exemple.fr/page#jeton=abc', 'https://exemple.fr/page'],
    ['https://jeanne:secret@exemple.fr/', 'https://exemple.fr/'],
    ['http://localhost:4173/a?b#c', 'http://localhost:4173/a?'],
    ['blob:https://exemple.fr/3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'blob:https://exemple.fr/'],
  ])('%s is recorded as %s', (address, expected) => {
    expect(recordedUrl(address)).toBe(expected);
  });

  it('still parses, so the origin can be read back', () => {
    expect(new URL(recordedUrl('https://exemple.fr/a?b=c')).origin).toBe('https://exemple.fr');
  });
});
