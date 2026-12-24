import { type BudgetConfig, type CachePass, type RawCapture, type ThrottleProfile } from '@balise/schemas';
import { fill, fillCount, type Counted } from '@balise/i18n';
import { append } from '@balise/ledger';
import { medianRunIndex, NOT_REPRODUCIBLE } from '@balise/measure-core';
import {
  buildSession,
  DEFAULT_GRID,
  estimateCarbon,
  isMeasured,
  type MeasuredSession,
  type ReadSession,
  type Scenario,
} from '@balise/evidence';
import { measure as runMeasurement, recordedUrl } from '@balise/runner';
import { UsageError, type Session } from '../io.js';
import { estimateText, figuresTable, scenarioTitle } from '../figures.js';
import { measured, shortHash, table } from '../print.js';
import { sourceOf } from '../source.js';
import { organizationOf, readRecorded, slug, type Workspace } from '../workspace.js';

export interface MeasureCommand {
  targets: readonly string[];
  baseUrl?: string;
  profiles?: ThrottleProfile[];
  passes?: CachePass[];
  runs?: number;
  sessions: number;
  coverage: boolean;
}

interface Target {
  scenario: Scenario;
  /** the address as given. what is recorded has its query string taken off. */
  url: string;
}

function httpUrl(session: Session, address: string, base?: string): URL {
  const url = URL.parse(address, base);
  if (url === null || !['http:', 'https:'].includes(url.protocol)) {
    throw new UsageError(fill(session.t.cli.errors.badAddress, { address }));
  }
  return url;
}

export function targetsOf(session: Session, config: BudgetConfig | null, command: MeasureCommand): Target[] {
  const { errors } = session.t.cli;
  const profiles = command.profiles ?? config?.profiles ?? ['mobile-4g'];
  const passes = command.passes ?? config?.passes ?? ['cold'];
  const base = command.baseUrl ?? config?.baseUrl ?? undefined;
  const pages: Omit<Scenario, 'profile' | 'pass'>[] = [];
  const addresses = new Map<string, string>();

  const addPage = (page: { id: string; label: string; path: string }) => {
    if (base === undefined) throw new UsageError(errors.noBaseUrl);
    const url = httpUrl(session, page.path, httpUrl(session, base).origin);
    addresses.set(page.id, url.href);
    pages.push({ id: page.id, label: page.label, route: url.pathname, url: recordedUrl(url.href) });
  };

  if (command.targets.length === 0) {
    const scenarios = config?.scenarios ?? [];
    if (scenarios.length === 0) {
      throw new UsageError(config === null ? fill(errors.noConfig, { dir: session.io.cwd }) : errors.noScenarios);
    }
    scenarios.forEach(addPage);
  }
  for (const target of command.targets) {
    const known = config?.scenarios.find((scenario) => scenario.id === target);
    if (known !== undefined) {
      addPage(known);
      continue;
    }
    if (!target.includes('://')) {
      throw new UsageError(
        fill(errors.unknownScenario, { id: target, known: config?.scenarios.map(({ id }) => id).join(', ') || '-' }),
      );
    }
    const url = httpUrl(session, target);
    // an address balise.yml already names keeps the history it has.
    const named = config?.scenarios.find(
      (scenario) => base !== undefined && new URL(scenario.path, base).href === url.href,
    );
    const id = named?.id ?? slug(`${url.host}${url.pathname}`);
    addresses.set(id, url.href);
    pages.push({ id, label: named?.label ?? `${url.host}${url.pathname}`, route: url.pathname, url: recordedUrl(url.href) });
  }
  return pages.flatMap((page) =>
    profiles.flatMap((profile) =>
      passes.map((pass) => ({ scenario: { ...page, profile, pass }, url: addresses.get(page.id)! })),
    ),
  );
}

export async function measure(session: Session, workspace: Workspace, command: MeasureCommand): Promise<number> {
  const { io, t, locale } = session;
  const { config, register } = workspace;
  const targets = targetsOf(session, config, command);
  const organizationId = await organizationOf(workspace);
  const source = await sourceOf(io, workspace.folder);
  const recorded = new Set<string>();

  for (let index = 1; index <= command.sessions; index += 1) {
    for (const { scenario, url } of targets) {
      const result = await runMeasurement({
        url,
        profile: scenario.profile,
        pass: scenario.pass,
        coverage: command.coverage,
        ...((command.runs ?? config?.runs) === undefined ? {} : { runs: command.runs ?? config!.runs }),
        onRun: (run, runs) =>
          io.progress(
            fill(command.sessions === 1 ? t.cli.measure.progress : t.cli.measure.progressSessions, {
              label: scenario.label,
              profile: scenario.profile,
              session: index,
              sessions: command.sessions,
              run,
              runs,
            }),
          ),
      });
      const payload = await buildSession({ scenario, measured: result, source, putCapture: register.putCapture });
      const entry = await append(register, { organizationId, kind: 'run', refId: scenario.id, payload }, { now: io.now });
      if (index === command.sessions) recorded.add(entry.entryHash);
    }
  }
  io.progress(null);

  const { series } = await readRecorded(session, workspace);
  const sessions = series.flatMap((one) => one.sessions).filter((one) => recorded.has(one.hash));
  const captures = new Map<string, RawCapture>();
  for (const one of sessions) {
    for (const run of one.value.runs) {
      captures.set(run.capture, (await register.getCapture(run.capture)) as RawCapture);
    }
  }
  for (const one of sessions) io.out(`\n${sessionReport(session, one, captures, config?.referenceModel ?? 'swd@4.0')}`);

  io.out('');
  if (sessions.some((one) => !one.auditable)) io.out(t.cli.measure.notAuditable);
  for (const metricId of NOT_REPRODUCIBLE) io.out(fill(t.cli.measure.notReproducible, { metric: t.metrics[metricId] }));
  const missing = Math.max(0, ...sessions.filter(isMeasured).map(missingHistory));
  if (missing > 0) io.out(fillCount(locale, t.cli.measure.needsHistory, missing));
  return sessions.every(isMeasured) ? 0 : 1;
}

/** sessions still to come before the next one is judged against a floor. */
function missingHistory(session: MeasuredSession): number {
  const { floor } = session.reading.figures.transferred_bytes;
  return floor.status === 'established' ? 0 : Math.max(0, floor.requiredCount - floor.sampleCount - 1);
}

function sessionReport(
  session: Session,
  one: ReadSession,
  captures: ReadonlyMap<string, RawCapture>,
  referenceModel: string,
): string {
  const { locale } = session;
  const strings = session.t.cli.measure;
  const lines = [scenarioTitle(session, one.value.scenario)];
  for (const failure of one.value.failures) lines.push(`  ${fill(strings.failedRun, failure)}`);

  if (one.reading.status === 'insufficient-runs') {
    const { runs, required } = one.reading;
    lines.push(`  ${fillCount(locale, strings.tooFewRuns, runs, { required })}`);
  }
  if (one.reading.status === 'mixed-environments') lines.push(`  ${strings.mixedEnvironments}`);
  if (isMeasured(one)) {
    const estimate = estimateCarbon(one.reading.figures, { grid: DEFAULT_GRID, greenHostingFactor: 0, referenceModel });
    lines.push(figuresTable(session, one), estimateText(session, estimate, DEFAULT_GRID, false));
  }
  lines.push(...cutShort(session, one, captures));
  if (isMeasured(one)) lines.push(...heaviest(session, one, captures));
  lines.push(`  ${fill(strings.recorded, { hash: shortHash(one.hash), sequence: one.sequence })}`);
  if (one.value.fingerprint?.coverageEnabled) lines.push(`  ${strings.coverage}`);
  return lines.join('\n');
}

/** the answers that never arrived whole, each named once however many runs it happened in. */
function cutShort({ t, locale }: Session, one: ReadSession, captures: ReadonlyMap<string, RawCapture>): string[] {
  const strings = t.cli.measure;
  const names = (of: (capture: RawCapture) => readonly { url: string }[]) => [
    ...new Set(
      one.value.runs.flatMap((run) => {
        const capture = captures.get(run.capture)!;
        return of(capture).map(({ url }) => nameOf(url, capture));
      }),
    ),
  ];
  const line = (forms: Counted, found: string[]) =>
    found.length === 0
      ? []
      : [`  ${fillCount(locale, forms, found.length, { names: found.slice(0, 3).join(', ') + (found.length > 3 ? ', …' : '') })}`];
  return [
    ...line(strings.cutShort, names((capture) => capture.resources.filter((resource) => resource.cutShort))),
    ...line(strings.unsized, names((capture) => capture.unsizedResponses ?? [])),
  ];
}

/** a path on the audited service, a whole address anywhere else. */
function nameOf(url: string, capture: RawCapture): string {
  const { origin, pathname } = new URL(url);
  const name = origin === capture.serviceOrigin ? pathname : `${origin}${pathname}`;
  return name.length > 70 ? `${name.slice(0, 69)}…` : name;
}

/**
 * the five largest responses of the run that sits on the median. an aggregate
 * has no page of its own, so the list names one that was really loaded.
 */
function heaviest(session: Session, one: MeasuredSession, captures: ReadonlyMap<string, RawCapture>): string[] {
  const { pass } = one.value.scenario;
  const index = medianRunIndex(one.value.runs.map((run) => ({ pass, values: run.values })), 'transferred_bytes');
  const capture = index === null ? undefined : captures.get(one.value.runs[index]!.capture);
  if (capture === undefined) return [];
  const rows = [...capture.resources]
    .sort((a, b) => b.transferredBytes - a.transferredBytes)
    .slice(0, 5)
    .map((resource) => [measured(resource.transferredBytes, 'bytes', session.locale), nameOf(resource.url, capture)]);
  return ['', `  ${session.t.cli.measure.heaviest}`, table(rows, '>')];
}
