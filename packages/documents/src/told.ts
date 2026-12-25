import { METRIC_UNIT } from '@balise/schemas';
import type { RegisterCheck, RegisterFinding } from '@balise/evidence';
import { catalogs, fill, fillCount, type Locale } from '@balise/i18n';
import type { EvidenceCheck, EvidenceFinding, PageCheck } from './verify.js';
import { words } from './words.js';

// what a check found, in words. the command line and the app both say it, and in the same words.

export interface Told {
  /** what was checked, and how it came out. */
  rows: [string, string][];
  /** whatever does not hold, each after the entry it is in where there is one. */
  problems: string[][];
}

export function tellRegister({ findings, head, captures, metrics }: RegisterCheck, locale: Locale): Told {
  const { problems, register: t } = catalogs[locale].verify;
  const count = (...checks: RegisterFinding['check'][]) => {
    const some = findings.filter(({ check }) => checks.includes(check)).length;
    return some === 0 ? null : fillCount(locale, problems, some);
  };
  return {
    rows: [
      [t.chain, count('chain', 'unreadable') ?? fill(t.chainIntact, { head: head ?? '-' })],
      [t.captures, count('capture-missing', 'capture-altered') ?? fillCount(locale, t.capturesOk, captures)],
      [t.metrics, count('metric') ?? fillCount(locale, t.metricsOk, metrics)],
    ],
    problems: findings.map((finding) => [fill(t.entry, { sequence: finding.sequence }), inRegister(finding, locale)]),
  };
}

function inRegister(finding: RegisterFinding, locale: Locale): string {
  const { findings: t } = catalogs[locale].verify.register;
  switch (finding.check) {
    case 'chain':
      return t[finding.reason];
    case 'capture-missing':
      return fill(t.captureMissing, { run: finding.run });
    case 'capture-altered':
      return fill(t.captureAltered, { run: finding.run });
    case 'unreadable':
      return fill(t.unreadable, { detail: finding.detail });
    case 'metric': {
      const { value } = words(locale);
      const unit = METRIC_UNIT[finding.metricId];
      return fill(t.metric, {
        ...{ run: finding.run, metric: catalogs[locale].metrics[finding.metricId] },
        ...{ recorded: value(finding.recorded, unit), recomputed: value(finding.recomputed, unit) },
      });
    }
  }
}

type DocumentCheck = EvidenceCheck & { page: PageCheck };

/** a document, by what it calls itself. null when it cannot be read that far. */
export function titleOf({ contents, evidence }: DocumentCheck, locale: Locale): string | null {
  if (contents === null) return null;
  const { config, dossier } = contents;
  const { t, moment } = words(locale);
  const title = fill(catalogs[locale].verify.document.title, {
    ...{ kind: t.kinds[evidence.kind], service: config.service },
    ...{ supplier: dossier.supplier, date: moment(evidence.generatedAt) },
  });
  return dossier.example ? `${title} (${t.exampleMark})` : title;
}

/** `pages`: how many a pdf has, and null for a page of html. */
export function tellDocument(check: DocumentCheck, pages: number | null, locale: Locale): Told {
  const t = catalogs[locale].verify.document;
  const { rows, problems } = tellRegister(check.register, locale);
  return {
    rows: [[t.evidence, check.digest], ...rows, [t.page, ofPage(check.page, pages, locale)]],
    problems: [
      ...problems,
      ...(check.unreadable === null ? [] : [[fill(t.unreadable, { detail: check.unreadable })]]),
      ...check.findings.map((finding) => [inEvidence(finding, locale)]),
    ],
  };
}

function ofPage(page: PageCheck, pages: number | null, locale: Locale): string {
  const t = catalogs[locale].verify.document;
  switch (page.status) {
    case 'same':
      return pages === null ? t.sameHtml : fillCount(locale, t.samePdf, pages);
    case 'text-differs':
      return fillCount(locale, t.differs, page.differences.length);
    case 'look-differs':
      return t.look;
    case 'other-template':
      return fill(t.template, { template: page.template });
    case 'not-drawn':
      return t.notDrawn;
  }
}

function inEvidence(finding: EvidenceFinding, locale: Locale): string {
  const { findings: t } = catalogs[locale].verify.document;
  const { moment } = words(locale);
  switch (finding.check) {
    case 'withheld':
      return fill(t.withheld, { sequence: finding.sequence, subject: finding.refId });
    case 'stray-capture':
      return fill(t.stray, { digest: finding.digest });
    case 'dated-before':
      return fill(t.dated, { at: moment(finding.generatedAt), last: moment(finding.lastEntry) });
  }
}

export interface ToldDifference {
  where: string;
  shown: string;
  expected: string;
}

/** more of them than this and nobody reads the list. */
const MOST = 20;

/** the places where a page does not say what its evidence gives, and how many more there are. */
export function tellDifferences(page: PageCheck, locale: Locale): { places: ToldDifference[]; more: string | null } {
  if (page.status !== 'text-differs') return { places: [], more: null };
  const t = catalogs[locale].verify.document;
  const cut = (text: string) => (text === '' ? t.nothing : text.length > 160 ? `${text.slice(0, 159)}…` : text);
  const places = page.differences.slice(0, MOST).map(({ section, shown, expected, page: number }) => ({
    where: [number === undefined ? '' : fill(t.onPage, { page: number }), section].filter((part) => part !== '').join(', '),
    ...{ shown: cut(shown), expected: cut(expected) },
  }));
  const rest = page.differences.length - places.length;
  return { places, more: rest === 0 ? null : fillCount(locale, t.more, rest) };
}
