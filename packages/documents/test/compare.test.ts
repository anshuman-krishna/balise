import { describe, expect, it } from 'vitest';
import { blocksOf, differences } from '../src/compare.js';

const PAGE = `<title>t</title><h2>Mesures</h2><table><tr><td>Accueil</td><td><span>843&#160;ko</span> ± 1&#160;ko</td></tr>
<tr><td>Acte de naissance</td><td>511&#160;ko</td></tr></table><h2>Suite</h2><p>rien &amp; plus &lt;rien&gt;</p><script>{"a":"<p>caché</p>"}</script>`;
const textOf = (html: string) => blocksOf(html).map((block) => block.text).join(' ');

describe('blocksOf', () => {
  it('gives each cell and paragraph with the heading above it, and leaves scripts out', () => {
    expect(blocksOf(PAGE).slice(1)).toEqual([
      { section: 'Mesures', text: 'Mesures' },
      { section: 'Mesures', text: 'Accueil' },
      { section: 'Mesures', text: '843 ko ± 1 ko' },
      { section: 'Mesures', text: 'Acte de naissance' },
      { section: 'Mesures', text: '511 ko' },
      { section: 'Suite', text: 'Suite' },
      { section: 'Suite', text: 'rien & plus <rien>' },
    ]);
  });
});

it('reads a hostile page in one pass', () => {
  for (const piece of ['<a "', '<!--', '<script>', '</', '&a', '<h2>']) {
    const started = performance.now();
    blocksOf(piece.repeat(200_000));
    expect(performance.now() - started, piece).toBeLessThan(5_000);
  }
});

describe('differences', () => {
  const against = (html: string) => differences(blocksOf(PAGE), textOf(html));

  it('finds none in the page itself, however its white space fell', () => {
    expect(against(PAGE)).toEqual([]);
    expect(differences(blocksOf(PAGE), textOf(PAGE).split(' ').join('\n\n'))).toEqual([]);
  });

  it('looks past what cannot be seen, and past how an accent is written', () => {
    const page = blocksOf('<p>Mairie d\u2019E\u0301vry\u2028\u200bEssonne</p>');
    expect(differences(page, 'Mairie d\u2019\u00c9vryEssonne')).toEqual([]);
  });

  it('names the changed figure and finds its way back', () => {
    expect(against(PAGE.replace('843', '612'))).toMatchObject([
      { section: 'Mesures', expected: '843 ko ± 1 ko', shown: '612ko±1ko' },
    ]);
  });

  it('reports two changes as two', () => {
    const found = against(PAGE.replace('843', '612').replace('rien &amp;', 'tout &amp;'));
    expect(found.map(({ section, shown }) => [section, shown])).toEqual([
      ['Mesures', '612ko±1ko'],
      ['Suite', 'tout&plus<rien>'],
    ]);
  });

  it('reports what was taken out and what was added', () => {
    expect(against(PAGE.replace('<td>511&#160;ko</td>', ''))).toMatchObject([{ expected: '511 ko', shown: '' }]);
    expect(against(PAGE.replace('<h2>Suite</h2>', '<p>signé</p><h2>Suite</h2>'))).toMatchObject([
      { shown: expect.stringContaining('signé') },
    ]);
    expect(against(`${PAGE}<p>lu et approuvé</p>`)).toMatchObject([{ expected: '', shown: 'luetapprouvé' }]);
  });
});
