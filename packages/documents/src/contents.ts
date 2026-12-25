import {
  BUDGET_METRIC_ID,
  METRIC_UNIT,
  type BudgetAssessment,
  type BudgetConfig,
  type BudgetRule,
  type CachePass,
  type CriterionAssessment,
  type FingerprintField,
  type GridIntensity,
  type MetricId,
  type RawCapture,
  type RulePack,
  type ThrottleProfile,
  type Unit,
} from '@balise/schemas';
import {
  assessBudgets,
  compareSessions,
  DEFAULT_GRID,
  estimateCarbon,
  isMeasured,
  readRegister,
  readSeries,
  seriesKey,
  type CarbonEstimate,
  type Comparison,
  type Figure,
  type MeasuredSession,
  type ReadSession,
  type Register,
  type Withdrawn,
} from '@balise/evidence';
import { fingerprintDifferences } from '@balise/measure-core';
import { CONFIG_FILE, readConfig, type FileIssue } from '@balise/budgets';
import { catalogs } from '@balise/i18n';
import { evaluate } from '@balise/criteria-engine';
import { rgesn2024v2 } from '@balise/rule-packs';
import { DOSSIER_FILE, readDossier, type Dossier, type WrittenCommitment } from './dossier.js';
import type { DocumentEvidence } from './evidence.js';
import { dayOf } from './words.js';

/** one page of balise.yml under one profile and one cache pass. */
export interface Page {
  id: string;
  label: string;
  profile: ThrottleProfile;
  pass: CachePass;
  /** oldest first, up to the end of what the document covers. */
  sessions: ReadSession[];
  /** those it reports on: the period of a report, or all of them. */
  covered: ReadSession[];
  /** the session its figures are quoted from. */
  current: MeasuredSession | null;
}

export interface Judgement {
  figure: Figure | null;
  /** (threshold - measured) / threshold: METHODOLOGY.md 10.3. */
  margin: number | null;
  /** unsettled: measured with a metric that does not reproduce, so neither met nor exceeded. */
  state: 'met' | 'exceeded' | 'unsettled' | 'unmeasured';
  /** the threshold is no further away than the noise floor. */
  withinNoise: boolean;
}

export interface Commitment extends WrittenCommitment, Judgement {
  measuredOn: Page;
  metricId: MetricId;
  unit: Unit;
  /** signed by the end of what the document covers. */
  signed: boolean;
}

export interface LimitReading {
  page: Page;
  assessment: BudgetAssessment;
  figure: Figure;
}

export type PeriodEvent = { at: string; sequence: number } & (
  | { kind: 'override'; override: Register['overrides'][number]['value'] }
  | { kind: 'withdrawn'; withdrawn: Withdrawn }
  | { kind: 'environment'; page: Page; fields: FingerprintField[] }
  | { kind: 'failed'; page: Page; runs: number; required: number }
  | { kind: 'mixed'; page: Page }
  | { kind: 'document'; document: Register['documents'][number]['value'] }
);

/** what a document says, computed from its evidence and from nothing else. */
export interface Contents {
  evidence: DocumentEvidence;
  config: BudgetConfig;
  dossier: Dossier;
  register: Register;
  pages: Page[];
  commitments: Commitment[];
}

/** balise.yml or dossier.yml does not read, or does not say what this kind of document needs. */
export class FilesUnreadable extends Error {
  override name = 'FilesUnreadable';
  readonly file: string;
  readonly issues: readonly FileIssue[];

  constructor(file: string, issues: readonly FileIssue[]) {
    super(issues.map(({ line, message }) => `${file}:${line}: ${message}`).join('\n'));
    this.file = file;
    this.issues = issues;
  }
}

export function readFiles(
  { kind, config: configText, dossier: dossierText, locale }: Pick<DocumentEvidence, 'kind' | 'config' | 'dossier' | 'locale'>,
): { config: BudgetConfig; dossier: Dossier } {
  const config = readConfig(configText, locale);
  if (config.status === 'invalid') throw new FilesUnreadable(CONFIG_FILE, config.issues);
  const dossier = readDossier(dossierText, config.config, locale);
  if (dossier.status === 'invalid') throw new FilesUnreadable(DOSSIER_FILE, dossier.issues);
  const { needs } = catalogs[locale].files;
  const lacks = (file: string, message: string) => new FilesUnreadable(file, [{ line: 1, message }]);
  if (config.config.scenarios.length === 0) throw lacks(CONFIG_FILE, needs.pages);
  if (kind === 'rapport' && dossier.dossier.contract === undefined) throw lacks(DOSSIER_FILE, needs.contract);
  if (kind === 'declaration' && dossier.dossier.declaration === undefined) throw lacks(DOSSIER_FILE, needs.declaration);
  return { config: config.config, dossier: dossier.dossier };
}

export function readContents(evidence: DocumentEvidence): Contents {
  const { config, dossier } = readFiles(evidence);
  const register = readRegister(evidence.entries);
  const pages = readPages(evidence, config, register);
  const lastDay = evidence.period?.to ?? dayOf(evidence.generatedAt);
  const commitments = dossier.commitments.map((written): Commitment => {
    const metricId = BUDGET_METRIC_ID[written.metric];
    // readDossier has refused a commitment on anything balise.yml does not measure.
    const measuredOn = pages.find(
      ({ id, profile, pass }) => id === written.page && profile === written.profile && pass === written.pass,
    )!;
    return {
      ...written,
      ...judge(measuredOn.current, metricId, written.threshold),
      ...{ measuredOn, metricId, unit: METRIC_UNIT[metricId] },
      signed: written.signedOn !== null && written.signedOn <= lastDay,
    };
  });
  return { evidence, config, dossier, register, pages, commitments };
}

export function judge(session: MeasuredSession | null, metricId: MetricId, threshold: number): Judgement {
  if (session === null) return { figure: null, margin: null, state: 'unmeasured', withinNoise: false };
  const figure = session.reading.figures[metricId];
  if (figure.confidence === null) return { figure, margin: null, state: 'unsettled', withinNoise: false };
  return {
    figure,
    margin: (threshold - figure.median) / threshold,
    state: figure.median > threshold ? 'exceeded' : 'met',
    withinNoise: figure.floor.status === 'established' && Math.abs(threshold - figure.median) <= figure.floor.value,
  };
}

function readPages({ period }: DocumentEvidence, config: BudgetConfig, register: Register): Page[] {
  const byKey = new Map(readSeries(register).map((series) => [series.key, series.sessions]));
  return config.scenarios.flatMap(({ id, label }) =>
    config.profiles.flatMap((profile) =>
      config.passes.map((pass): Page => {
        const all = byKey.get(seriesKey({ id, profile, pass })) ?? [];
        // the register's own date, which the chain covers, and not the one a session gives itself.
        const sessions = all.filter(({ at }) => period === null || dayOf(at) <= period.to);
        const covered = sessions.filter(({ at }) => period === null || dayOf(at) >= period.from);
        return { id, label, profile, pass, sessions, covered, current: covered.filter(isMeasured).at(-1) ?? null };
      }),
    ),
  );
}

/** the sessions whose figures are printed, and whose captures come along. */
export const quotedSessions = ({ pages }: Contents): MeasuredSession[] => pages.flatMap((page) => page.current ?? []);

/** every capture of one quoted session, in the order of its runs. */
export const capturesOf = ({ evidence }: Contents, session: MeasuredSession): RawCapture[] =>
  session.value.runs.map(({ capture }) => evidence.captures[capture] as RawCapture);

/** the grid the estimates are made with, and whether the supplier named it. */
export function gridOf({ dossier }: Contents): GridIntensity {
  return dossier.grid === undefined
    ? DEFAULT_GRID
    : { gCO2ePerKwh: dossier.grid.gco2e_per_kwh, source: 'declared-default', zone: dossier.grid.zone };
}

export function estimateOf(contents: Contents, session: MeasuredSession): CarbonEstimate {
  return estimateCarbon(session.reading.figures, {
    grid: gridOf(contents),
    greenHostingFactor: contents.dossier.hosting?.renewable === true ? 1 : 0,
    referenceModel: contents.config.referenceModel,
  });
}

/** the absolute limits of balise.yml against each page. growth is judged on a merge, not here. */
export function readLimits(contents: Contents): { readings: LimitReading[]; unmatched: BudgetRule[]; growth: boolean } {
  const { evidence, config, register, pages } = contents;
  const rules = config.rules.filter((rule) => rule.kind === 'absolute');
  const measured = pages.filter((page) => page.current !== null);
  const { sessions, unmatched } = assessBudgets({
    config: { ...config, rules },
    sessions: measured.map((page) => ({ candidate: page.current! })),
    overrides: register.overrides,
    at: evidence.generatedAt,
  });
  const readings = sessions.flatMap(({ session, assessments }, index) =>
    assessments.map((assessment) => ({
      ...{ page: measured[index]!, assessment },
      figure: session.reading.figures[assessment.metricId],
    })),
  );
  return { readings, unmatched, growth: rules.length < config.rules.length };
}

/** the first session of the period against the last, by the one function that decides. */
export function acrossPeriod(page: Page): Comparison | null {
  const measured = page.covered.filter(isMeasured);
  return measured.length < 2 ? null : compareSessions(measured[0]!, measured.at(-1)!);
}

export function readEvents({ evidence, register, pages }: Contents): PeriodEvent[] {
  const period = evidence.period!;
  const recordedAt = new Map(evidence.entries.map((entry) => [entry.entryHash, entry.createdAt]));
  const events: PeriodEvent[] = [
    ...register.overrides.map(({ at, sequence, value }) => ({ at, sequence, kind: 'override' as const, override: value })),
    ...register.documents.map(({ at, sequence, value }) => ({ at, sequence, kind: 'document' as const, document: value })),
    ...register.withdrawn.map((withdrawn) => ({
      ...{ at: recordedAt.get(withdrawn.by)!, sequence: withdrawn.sequence },
      ...{ kind: 'withdrawn' as const, withdrawn },
    })),
  ].filter(({ at }) => dayOf(at) >= period.from && dayOf(at) <= period.to);

  for (const page of pages) {
    for (const session of page.covered) {
      const { at, sequence, reading } = session;
      if (reading.status === 'insufficient-runs') {
        events.push({ at, sequence, kind: 'failed', page, runs: reading.runs, required: reading.required });
      } else if (reading.status === 'mixed-environments') {
        events.push({ at, sequence, kind: 'mixed', page });
      }
      const before = page.sessions.slice(0, page.sessions.indexOf(session)).findLast(isMeasured);
      if (before === undefined || !isMeasured(session)) continue;
      const fields = fingerprintDifferences(before.value.fingerprint!, session.value.fingerprint!);
      if (fields.length > 0) events.push({ at, sequence, kind: 'environment', page, fields });
    }
  }
  return events.sort((a, b) => a.sequence - b.sequence);
}

/** every criterion of the referential, with the last answer someone gave. */
export function readAnswers({ register }: Pick<Contents, 'register'>): { pack: RulePack; assessments: CriterionAssessment[] } {
  const pack = rgesn2024v2;
  const attestations = Object.fromEntries(
    register.attestations
      .filter(({ value }) => value.pack === `${pack.id}@${pack.version}`)
      .map(({ value, at }) => {
        const { criterionId, status, justification, attestedBy, evidenceRefs } = value;
        const given = { status, attestedBy, attestedAt: at, evidenceRefs };
        return [criterionId, justification === undefined ? given : { ...given, justification }];
      }),
  );
  return { pack, assessments: evaluate(pack, { metrics: {}, attestations }) };
}
