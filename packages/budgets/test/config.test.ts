import { describe, expect, it } from 'vitest';
import { BudgetConfig } from '@balise/schemas';
import type { Locale } from '@balise/i18n';
import { readConfig } from '../src/config.js';
import { notationOf } from '../src/quantities.js';
import { CANON_YAML } from './fixtures/config.js';

function ok(source: string) {
  const result = readConfig(source, 'en');
  if (result.status !== 'ok') {
    throw new Error(`expected ok, got ${result.issues.map((issue) => issue.message).join('; ')}`);
  }
  return result.config;
}

function invalid(source: string, locale: Locale = 'en') {
  const result = readConfig(source, locale);
  if (result.status !== 'invalid') throw new Error('expected a refusal');
  return result.issues;
}

const MINIMAL = ['version: 1', 'service: portail', 'profiles: [mobile-4g]', 'reference_model: swd@4.0'].join('\n');

function withBudget(block: string): string {
  return `${MINIMAL}\nbudgets:\n  - scope: /a\n    ${block}\n`;
}

describe('quantities', () => {
  it('reads decimal byte units, because a kilobyte on the wire is a thousand bytes', () => {
    const { parse } = notationOf('bytes');
    expect(parse('900KB')).toBe(900_000);
    expect(parse('1.3MB')).toBe(1_300_000);
    expect(parse('512 B')).toBe(512);
  });

  it('reads binary units when they are asked for by name', () => {
    expect(notationOf('bytes').parse('1KiB')).toBe(1_024);
  });

  it('refuses a size with no unit, which would be ambiguous', () => {
    expect(notationOf('bytes').parse('900')).toBeNull();
    expect(notationOf('bytes').parse('900 kilobytes')).toBeNull();
  });

  it('reads percentages and counts, and none below zero', () => {
    expect(notationOf('pct').parse('30%')).toBe(30);
    expect(notationOf('pct').parse('+3%')).toBe(3);
    expect(notationOf('pct').parse('-3%')).toBeNull();
    expect(notationOf('count').parse('90')).toBe(90);
    expect(notationOf('count').parse('90.5')).toBeNull();
  });

  it('reads a time with its unit or without', () => {
    const { parse } = notationOf('ms');
    expect(['250ms', '250 ms', '250'].map(parse)).toEqual([250, 250, 250]);
    expect(['250s', '0.25', 'ms'].map(parse)).toEqual([null, null, null]);
  });

  it('gives an example of each that it reads itself', () => {
    for (const unit of ['bytes', 'pct', 'count', 'ms'] as const) {
      const { parse, example } = notationOf(unit);
      expect(parse(example), unit).toBeGreaterThan(0);
    }
  });
});

describe('reading balise.yml', () => {
  const config = ok(CANON_YAML);

  it('satisfies the published contract', () => {
    expect(() => BudgetConfig.parse(config)).not.toThrow();
  });

  it('carries the settings the file states', () => {
    expect(config).toMatchObject({
      version: 1,
      service: 'portail-metropolitain',
      runs: 5,
      profiles: ['desktop-fibre', 'mobile-4g'],
      referenceModel: 'swd@4.0',
      noiseFloor: 'auto',
      check: { blockMergeOn: 'fail', annotateFiles: true },
    });
  });

  it('turns every threshold into the metric canonical unit and keeps what was written', () => {
    const first = config.rules[0]!;
    expect(first.metricId).toBe('transferred_bytes');
    expect(first.unit).toBe('bytes');
    expect(first.fail).toMatchObject({ value: 900_000, sourceText: '900KB' });
    expect(first.warn).toMatchObject({ value: 860_000, sourceText: '860KB' });
  });

  it('gives every rule the line it was written on, so a refusal can point at it', () => {
    expect(config.rules[0]!.line).toBe(12);
    expect(config.rules[0]!.fail!.line).toBe(12);
  });

  it('reads the three scope forms', () => {
    expect(config.rules.map((rule) => rule.scope)).toEqual([
      { kind: 'route', pattern: '/accueil' },
      { kind: 'route', pattern: '/demarches/*' },
      { kind: 'route', pattern: '/demarches/*' },
      { kind: 'journey', journey: 'demande-acte' },
      { kind: 'service' },
      { kind: 'service' },
    ]);
  });

  it('separates absolute limits from the growth limit', () => {
    const relative = config.rules.filter((rule) => rule.kind === 'relative');
    expect(relative).toHaveLength(1);
    expect(relative[0]).toMatchObject({ metricId: 'transferred_bytes', unit: 'pct' });
    expect(relative[0]!.warn).toMatchObject({ value: 3, sourceText: '+3%' });
  });

  it('accepts a bare value as the failing threshold', () => {
    const config = ok(withBudget('bytes: 900KB'));
    expect(config.rules[0]!.fail).toMatchObject({ value: 900_000 });
    expect(config.rules[0]!.warn).toBeNull();
  });

  it('defaults the check to blocking on failure, because that is what a budget is for', () => {
    expect(ok(withBudget('bytes: 900KB')).check).toEqual({ blockMergeOn: 'fail', annotateFiles: false });
  });
});

describe('the pages balise.yml names', () => {
  const PAGES = `${MINIMAL}
base_url: https://sevre-et-loire.example
passes: [cold, warm]
scenarios:
  - id: accueil
    path: /
    label: Accueil
  - id: acte-naissance
    path: /demarches/acte-naissance
budgets:
  - scope: /
    bytes: 900KB`;

  it('reads them, and names a page by its path when nothing better is given', () => {
    expect(ok(PAGES)).toMatchObject({
      baseUrl: 'https://sevre-et-loire.example',
      passes: ['cold', 'warm'],
      scenarios: [
        { id: 'accueil', path: '/', label: 'Accueil', line: 8 },
        { id: 'acte-naissance', path: '/demarches/acte-naissance', label: '/demarches/acte-naissance', line: 11 },
      ],
    });
  });

  it('has none, and measures cold, when the file says nothing', () => {
    expect(ok(withBudget('bytes: 900KB'))).toMatchObject({ baseUrl: null, scenarios: [], passes: ['cold'] });
  });

  it.each([
    ['two pages under one id', PAGES.replace('id: acte-naissance', 'id: accueil'), 11, /`accueil` is already taken/],
    ['an id with a space', PAGES.replace('id: accueil', 'id: Page 1'), 8, /lowercase letters/],
    ['a path with no slash', PAGES.replace('path: /demarches', 'path: demarches'), 12, /begins with/],
    ['a base_url with a path', PAGES.replace('.example', '.example/fr'), 5, /origin of the service/],
    ['a base_url that is not http', PAGES.replace('https:', 'file:'), 5, /origin of the service/],
    ['a base_url with credentials', PAGES.replace('https://', 'https://a:b@'), 5, /origin of the service/],
    ['an unknown pass', PAGES.replace('warm]', 'tiede]'), 6, /`passes` does not take `tiede`. choose from: cold, warm/],
  ])('refuses %s', (_, text, line, message) => {
    expect(invalid(text)).toEqual([{ line, message: expect.stringMatching(message) }]);
  });
});

describe('what the reader refuses', () => {
  it('refuses an unknown key rather than ignoring it: a typo would switch a limit off in silence', () => {
    expect(invalid(withBudget('bytez: 900KB'))[0]).toEqual({
      line: 7,
      message: expect.stringMatching(/^`budgets` does not know `bytez`. choose from: scope, bytes/),
    });
    expect(invalid(`${MINIMAL}\nblock_merge: fail\nbudgets:\n  - scope: /a\n    bytes: 900KB`)[0]!.message).toMatch(
      /^balise\.yml does not know `block_merge`/,
    );
  });

  it.each([
    ['a run count below three', `${MINIMAL}\nruns: 2\nbudgets: []`, 5, /never under 3/],
    ['a run count that is not a number', `${MINIMAL}\nruns: cinq\nbudgets: []`, 5, /never under 3/],
    ['a profile nobody defined', `${MINIMAL.replace('mobile-4g', 'mobile-5g')}\nbudgets: []`, 3, /does not take `mobile-5g`/],
    ['a reference model it does not carry', `${MINIMAL.replace('4.0', '3.0')}\nbudgets: []`, 4, /choose from: swd@4\.0, onebyte@2021/],
    ['a written noise floor', `${MINIMAL}\nnoise_floor: 5%\nbudgets: []`, 5, /only takes `auto`/],
    ['a file without budgets', MINIMAL, 1, /`budgets` is missing/],
    ['a threshold with no unit', withBudget('bytes: { fail: 900 }'), 7, /does not take `900`. it is written for instance 900KB/],
    ['a warning above its failure', withBudget('bytes: { warn: 950KB, fail: 900KB }'), 7, /below `fail`/],
    ['a budget with neither warn nor fail', withBudget('bytes: { }'), 7, /`warn`, `fail`, or both/],
    ['a growth allowance of zero', withBudget('relative_to_baseline: { fail: 0% }'), 7, /above 0%/],
    ['a growth allowance below zero', withBudget('relative_to_baseline: { fail: -3% }'), 7, /does not take `-3%`/],
    ['a metric on a limit that has one', withBudget('bytes: { fail: 1MB, metric: requests }'), 7, /does not know `metric`/],
    ['a scope it cannot place', `${MINIMAL}\nbudgets:\n  - scope: accueil\n    bytes: 900KB`, 6, /`accueil` is not a scope/],
    ['a check that is neither true nor false', `${MINIMAL}\nbudgets: []\ncheck: { annotate_files: oui }`, 6, /does not take `oui`/],
  ])('refuses %s', (_, text, line, message) => {
    expect(invalid(text)).toEqual([{ line, message: expect.stringMatching(message) }]);
  });

  it('reports every problem at once, in line order, in the language that was asked for', () => {
    const text = ['version: 2', 'service: portail', 'profiles: [mobile-5g]', 'reference_model: swd@4.0', 'runs: 1'].join('\n');
    expect(invalid(text, 'fr')).toEqual([
      { line: 1, message: '`version` n’accepte pas `2`. au choix : 1' },
      { line: 1, message: '`budgets` manque' },
      { line: 3, message: '`profiles` n’accepte pas `mobile-5g`. au choix : desktop-fibre, mobile-4g, mobile-3g' },
      { line: 5, message: '`runs` est un nombre entier, jamais moins de 3 : une médiane a besoin de relevés sous elle' },
    ]);
  });
});
