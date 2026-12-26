import { describe, expect, it } from 'vitest';
import { readConfig } from '@balise/budgets';
import { NOISE_FLOOR_MIN_HISTORY, NOISE_FLOOR_WINDOW } from '@balise/measure-core';
import type { BudgetConfig, GridIntensity } from '@balise/schemas';
import {
  assessBudgets,
  compareSessions,
  estimateCarbon,
  isMeasured,
  latestMeasured,
  readRegister,
  readSeries,
  type Series,
} from '../src/index.js';
import { around, scenarioOf, TestRegister } from './build.js';

const ACTE = scenarioOf('acte-naissance');
const PARIS: GridIntensity = { gCO2ePerKwh: 56, source: 'declared-default', zone: 'FR' };

async function seriesOf(register: TestRegister): Promise<Series[]> {
  return readSeries(readRegister(await register.entries()));
}

/** the least that gives the next session a floor. */
async function withFloor(bytes = 842_000): Promise<TestRegister> {
  const register = new TestRegister();
  for (let index = 0; index < NOISE_FLOOR_MIN_HISTORY; index += 1) await register.measured(ACTE, around(bytes));
  return register;
}

function configOf(text: string): BudgetConfig {
  const result = readConfig(`version: 1
service: sevre-et-loire
profiles: [mobile-4g]
reference_model: swd@4.0
budgets:
${text}`, 'en');
  if (result.status !== 'ok') throw new Error(JSON.stringify(result.issues));
  return result.config;
}

describe('readSeries', () => {
  it('gives a first session its median and spread, no floor, and low confidence', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000));
    const session = latestMeasured((await seriesOf(register))[0]!)!;
    const figure = session.reading.figures.transferred_bytes;
    expect(figure).toMatchObject({ median: 843_000, mad: 1_000, runs: 5, confidence: 'low' });
    expect(figure.floor).toMatchObject({ status: 'insufficient-history', sampleCount: 0, requiredCount: NOISE_FLOOR_MIN_HISTORY });
  });

  it('establishes the floor from the sessions before, never from the session itself', async () => {
    const register = await withFloor();
    const tenth = latestMeasured((await seriesOf(register))[0]!)!;
    expect(tenth.reading.figures.transferred_bytes.floor.status).toBe('insufficient-history');

    // a wild session is judged against the calm ones before it.
    await register.measured(ACTE, around(842_000, 90_000));
    const figure = latestMeasured((await seriesOf(register))[0]!)!.reading.figures.transferred_bytes;
    expect(figure.floor).toMatchObject({ status: 'established', value: 6_000, sampleCount: NOISE_FLOOR_MIN_HISTORY });
    // its own runs lie further apart than any page's floor allows for.
    expect(figure.confidence).toBe('low');
  });

  it('forgets how noisy a page was before its last twenty sessions', async () => {
    const register = new TestRegister();
    for (let index = 0; index < 30; index += 1) await register.measured(ACTE, around(842_000, 40_000));
    for (let index = 0; index < NOISE_FLOOR_WINDOW; index += 1) await register.measured(ACTE, around(842_000));
    const { floor } = latestMeasured((await seriesOf(register))[0]!)!.reading.figures.transferred_bytes;
    expect(floor).toMatchObject({ value: 6_000, sampleCount: NOISE_FLOOR_WINDOW });
  });

  it('starts a new history when the browser changes', async () => {
    const register = await withFloor();
    await register.measured(ACTE, around(842_000), { browserBuild: '142.0.0.0' });
    const session = latestMeasured((await seriesOf(register))[0]!)!;
    expect(session.reading.figures.transferred_bytes.floor).toMatchObject({ sampleCount: 0 });
  });

  it('keeps cold and warm, and each profile, apart', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000));
    await register.measured(scenarioOf('acte-naissance', { pass: 'warm' }), around(90_000));
    await register.measured(scenarioOf('acte-naissance', { profile: 'desktop-fibre' }), around(990_000));
    expect((await seriesOf(register)).map((series) => series.sessions.length)).toEqual([1, 1, 1]);
  });

  it('gives no figure below three runs, and none when the environment moved', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000).slice(0, 2), { failures: [{ run: 3, message: 'timeout' }] });
    await register.measured(ACTE, [], { failures: [{ run: 1, message: 'refused' }] });
    await register.measured(ACTE, around(842_000), { lastBuild: '142.0.0.0' });
    const [series] = await seriesOf(register);
    expect(series!.sessions.map((session) => session.reading.status)).toEqual([
      'insufficient-runs',
      'insufficient-runs',
      'mixed-environments',
    ]);
    expect(latestMeasured(series!)).toBeUndefined();
  });

  it('counts a session as audit evidence only inside the pinned container', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000));
    await register.measured(ACTE, around(842_000), { imageDigest: `sha256:${'a'.repeat(64)}`, region: 'fr-par' });
    expect((await seriesOf(register))[0]!.sessions.map((session) => session.auditable)).toEqual([false, true]);
  });
});

describe('readRegister', () => {
  it('drops a withdrawn session from the figures and keeps it in sight', async () => {
    const register = new TestRegister();
    const wrong = await register.measured(ACTE, around(5_000_000));
    await register.measured(ACTE, around(842_000), {
      supersedes: { entryHash: wrong.entryHash, reason: 'mesuré sur la préproduction' },
    });
    const read = readRegister(await register.entries());
    expect(read.sessions).toHaveLength(1);
    expect(read.withdrawn).toMatchObject([
      { hash: wrong.entryHash, kind: 'run', reason: 'mesuré sur la préproduction' },
    ]);
  });

  it('lists what it cannot read rather than skipping it', async () => {
    const register = new TestRegister();
    await register.record('run', 'x', { format: 'balise-session/9' });
    await register.record('rebaseline', 'x', {});
    expect(readRegister(await register.entries()).unreadable).toMatchObject([
      { sequence: 0, kind: 'run' },
      { sequence: 1, kind: 'rebaseline' },
    ]);
  });
});

describe('compareSessions', () => {
  it('goes through the floor: a change inside it is not a change', async () => {
    const register = await withFloor();
    await register.measured(ACTE, around(843_000));
    await register.measured(ACTE, around(930_000));
    const sessions = (await seriesOf(register))[0]!.sessions.filter(isMeasured);
    const verdict = (before: number, after: number) => {
      const comparison = compareSessions(sessions[before]!, sessions[after]!);
      if (comparison.status !== 'compared') throw new Error(comparison.status);
      return comparison.deltas.find((delta) => delta.metricId === 'transferred_bytes')!.classification;
    };
    const calm = NOISE_FLOOR_MIN_HISTORY;
    expect(verdict(calm - 1, calm)).toBe('no-significant-change');
    expect(verdict(calm, calm + 1)).toBe('regression');
    expect(verdict(calm + 1, calm)).toBe('improvement');
    expect(verdict(0, 1)).toBe('indeterminate');
  });

  it('gives script time its spread, and neither a grade nor a verdict', async () => {
    const register = await withFloor();
    await register.measured(ACTE, around(842_000).map((run) => ({ ...run, scriptMs: 400 })));
    const [before, after] = (await seriesOf(register))[0]!.sessions.filter(isMeasured).slice(-2);
    const { js_execution_ms: figure } = after!.reading.figures;
    // five runs that agree, and a floor: any other metric would be graded high, and this called a regression.
    expect(figure).toMatchObject({ median: 400, mad: 0, runs: 5, floor: { status: 'established' }, confidence: null });
    const comparison = compareSessions(before!, after!);
    if (comparison.status !== 'compared') throw new Error(comparison.status);
    expect(comparison.deltas.find((delta) => delta.metricId === 'js_execution_ms')).toMatchObject({
      value: 280,
      classification: 'indeterminate',
    });
  });

  it('refuses two environments and names what differs', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000));
    await register.measured(ACTE, around(842_000), { browserBuild: '142.0.0.0' });
    const [before, after] = (await seriesOf(register))[0]!.sessions.filter(isMeasured);
    expect(compareSessions(before!, after!)).toEqual({ status: 'different-environments', fields: ['browserBuild'] });
  });
});

describe('estimateCarbon', () => {
  const context = { grid: PARIS, greenHostingFactor: 1 as const, referenceModel: 'swd@4.0' };

  it('is a band with a mark on it, and carries the floor into the estimate', async () => {
    const register = await withFloor();
    await register.measured(ACTE, around(842_000));
    const { figures } = latestMeasured((await seriesOf(register))[0]!)!.reading;
    const estimate = estimateCarbon(figures, context);
    expect(estimate.low).toBeLessThan(estimate.high);
    expect(estimate.reference.id).toBe('swd');
    expect(estimate.noise!.low).toBeLessThan(estimate.reference.gCO2e);
    expect(estimate.noise!.high).toBeGreaterThan(estimate.reference.gCO2e);
    expect(estimate.inBand.map((model) => model.id)).toEqual(['swd', 'onebyte']);
    // a rating is not grams of energy, so it never gets a figure in grams here.
    expect(estimate.aside).toMatchObject([{ id: 'ecoindex', gCO2e: null }]);
  });

  it('draws no noise without a floor, and refuses a model it does not carry', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000));
    const { figures } = latestMeasured((await seriesOf(register))[0]!)!.reading;
    expect(estimateCarbon(figures, context).noise).toBeNull();
    for (const referenceModel of ['swd@3.0', 'ecoindex@1.0', 'nothing']) {
      expect(() => estimateCarbon(figures, { ...context, referenceModel })).toThrow(/swd@4.0, onebyte@/);
    }
  });
});

describe('assessBudgets', () => {
  const at = '2026-09-01T00:00:00.000Z';

  it('breaches on a limit once there is a floor, and not before', async () => {
    const config = configOf('  - scope: /acte-naissance\n    bytes: { fail: 900KB }');
    const register = new TestRegister();
    await register.measured(ACTE, around(930_000));
    const status = async () =>
      assessBudgets({
        config,
        sessions: (await seriesOf(register)).map((series) => ({ candidate: latestMeasured(series)! })),
        overrides: [],
        at,
      }).sessions[0]!.assessments[0]!.status;
    expect(await status()).toBe('non_evalue');
    for (let index = 0; index < 20; index += 1) await register.measured(ACTE, around(930_000));
    expect(await status()).toBe('breach');
  });

  it('names a rule that matched nothing', async () => {
    const register = await withFloor();
    const [series] = await seriesOf(register);
    const reading = assessBudgets({
      config: configOf('  - scope: /acte-naisance\n    bytes: { fail: 900KB }'),
      sessions: [{ candidate: latestMeasured(series!)! }],
      overrides: [],
      at,
    });
    expect(reading.sessions).toMatchObject([{ assessments: [] }]);
    expect(reading.unmatched).toMatchObject([{ scope: { pattern: '/acte-naisance' } }]);
  });

  it('does not judge growth against a baseline from another environment', async () => {
    const register = new TestRegister();
    await register.measured(ACTE, around(842_000), { browserBuild: '140.0.0.0' });
    for (let index = 0; index < 21; index += 1) await register.measured(ACTE, around(930_000));
    const sessions = (await seriesOf(register))[0]!.sessions.filter(isMeasured);
    const config = configOf('  - scope: service\n    relative_to_baseline: { fail: +5% }');
    const assess = (baseline: number) =>
      assessBudgets({
        config,
        sessions: [{ candidate: sessions.at(-1)!, baseline: sessions[baseline]! }],
        overrides: [],
        at,
      }).sessions[0]!.assessments[0]!;
    expect(assess(0)).toMatchObject({ status: 'non_evalue', reason: 'no-baseline' });
    expect(assess(1)).toMatchObject({ status: 'conforme' });
  });

  it('carries a recorded override onto the breach it covers', async () => {
    const register = await withFloor(930_000);
    const entry = await register.record('budget_override', '/acte-naissance', {
      scope: { kind: 'route', pattern: '/acte-naissance' },
      metricId: 'transferred_bytes',
      reason: 'vidéo de la campagne, retirée le 15 septembre',
      by: 'c.morel',
      expiresAt: '2026-09-15T00:00:00.000Z',
    });
    await register.measured(ACTE, around(930_000));
    const read = readRegister(await register.entries());
    const assess = (now: string) =>
      assessBudgets({
        config: configOf('  - scope: /acte-naissance\n    bytes: { fail: 900KB }'),
        sessions: [{ candidate: latestMeasured(readSeries(read)[0]!)! }],
        overrides: read.overrides,
        at: now,
      }).sessions[0]!.assessments[0]!;
    expect(assess(at)).toMatchObject({ status: 'breach', override: { by: 'c.morel', ledgerRef: entry.entryHash } });
    expect(assess('2026-10-01T00:00:00.000Z').override).toBeNull();
  });
});
