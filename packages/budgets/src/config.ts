import { z } from 'zod';
import {
  BlockMergeOn,
  BUDGET_METRIC_ID,
  BudgetMetricKey,
  CachePass,
  METRIC_UNIT,
  RELATIVE_KEY,
  ThrottleProfile,
  type BudgetConfig,
  type BudgetRule,
  type BudgetScope,
  type Threshold,
  type Unit,
} from '@balise/schemas';
import type { Locale } from '@balise/i18n';
import { bandModels } from '@balise/carbon-models';
import { MINIMUM_RUNS } from '@balise/measure-core';
import { flag, readFilled, refuse, rule, text, version, type FileIssue } from './filled-in.js';
import { quantity, type Quantity } from './quantities.js';

export const CONFIG_FILE = 'balise.yml';

interface Bounds {
  warn?: Quantity | undefined;
  fail?: Quantity | undefined;
}

const limits = <T extends Bounds>(shape: z.ZodType<T>) =>
  z
    .preprocess(
      // written on its own, a limit is the failing one: a budget that never fails is a note.
      (written) => (typeof written === 'string' ? { fail: written } : written),
      shape
        .refine(({ warn, fail }) => warn !== undefined || fail !== undefined, rule('bounds'))
        // every metric here regresses when it grows, so a warning above the failure is never reached.
        .refine(({ warn, fail }) => warn === undefined || fail === undefined || warn.value < fail.value, {
          ...rule('warnFirst'),
          path: ['warn'],
        }),
    )
    .optional();

const absolute = (unit: Unit) => limits(z.strictObject({ warn: quantity(unit).optional(), fail: quantity(unit).optional() }));

/** an allowance of zero would fail every run that is not an improvement. */
const allowance = quantity('pct').refine(({ value }) => value > 0, rule('growth'));

const scope = text.transform((written, context): BudgetScope => {
  if (written === 'service') return { kind: 'service' };
  if (written.startsWith('/')) return { kind: 'route', pattern: written };
  const journey = /^journey:\s*(\S.*)$/.exec(written)?.[1];
  return journey === undefined ? refuse(context, 'scope') : { kind: 'journey', journey };
});

const Budget = z.strictObject({
  scope,
  bytes: absolute('bytes'),
  requests: absolute('count'),
  dom_nodes: absolute('count'),
  js_time_ms: absolute('ms'),
  third_party_bytes: absolute('bytes'),
  third_party_share: absolute('pct'),
  [RELATIVE_KEY]: limits(
    z.strictObject({ warn: allowance.optional(), fail: allowance.optional(), metric: BudgetMetricKey.default('bytes') }),
  ),
});

const origin = text.transform((written, context) => {
  const url = URL.canParse(written) ? new URL(written) : null;
  const bare = url !== null && ['http:', 'https:'].includes(url.protocol) && `${url.origin}/` === url.href;
  return bare ? url.origin : refuse(context, 'origin');
});

const Page = z.strictObject({
  id: text.refine((written) => /^[a-z0-9][a-z0-9-]*$/.test(written), rule('id')),
  path: text.refine((written) => written.startsWith('/'), rule('path')),
  label: text.optional(),
});

const pages = z.array(Page).superRefine((all, context) => {
  all.forEach(({ id }, index) => {
    if (all.findIndex((page) => page.id === id) !== index) refuse(context, 'taken', { value: id }, [index, 'id']);
  });
});

const runs = text.transform((written, context) =>
  /^\d+$/.test(written) && Number(written) >= MINIMUM_RUNS
    ? Number(written)
    : refuse(context, 'runs', { minimum: MINIMUM_RUNS }),
);

const MODELS = bandModels().map(({ id, specVersion }) => `${id}@${specVersion}`);

const ConfigFile = z.strictObject({
  version,
  service: text,
  base_url: origin.optional(),
  scenarios: pages.default([]),
  runs: runs.default(5),
  profiles: z.array(ThrottleProfile).min(1),
  passes: z.array(CachePass).min(1).default(['cold']),
  reference_model: z.enum(MODELS),
  /** derived from measured dispersion. a floor written by hand is what the derived one is there to avoid. */
  noise_floor: text.refine((written) => written === 'auto', rule('floor')).optional(),
  budgets: z.array(Budget),
  check: z
    .strictObject({ block_merge_on: BlockMergeOn.default('fail'), annotate_files: flag.default(false) })
    .default({ block_merge_on: 'fail', annotate_files: false }),
});

export type ConfigResult = { status: 'ok'; config: BudgetConfig } | { status: 'invalid'; issues: FileIssue[] };

/** balise.yml, or everything that is wrong with it. a typo in a key is refused: it would switch a limit off. */
export function readConfig(source: string, locale: Locale): ConfigResult {
  const file = readFilled(source, CONFIG_FILE, ConfigFile, locale);
  if (file.status === 'invalid') return file;
  const { value, lineOf } = file;

  const rules = value.budgets.flatMap((budget, index): BudgetRule[] => {
    const read = (key: BudgetMetricKey | typeof RELATIVE_KEY, metric: BudgetMetricKey, unit: Unit): BudgetRule[] => {
      const bounds: Bounds | undefined = budget[key];
      if (bounds === undefined) return [];
      const at = ['budgets', index, key];
      const threshold = (name: 'warn' | 'fail'): Threshold | null =>
        bounds[name] === undefined ? null : { ...bounds[name], line: lineOf([...at, name]) };
      return [
        {
          kind: key === RELATIVE_KEY ? 'relative' : 'absolute',
          ...{ scope: budget.scope, metricId: BUDGET_METRIC_ID[metric], unit },
          ...{ warn: threshold('warn'), fail: threshold('fail'), line: lineOf(at) },
        },
      ];
    };
    return [
      ...BudgetMetricKey.options.flatMap((key) => read(key, key, METRIC_UNIT[BUDGET_METRIC_ID[key]])),
      ...read(RELATIVE_KEY, budget[RELATIVE_KEY]?.metric ?? 'bytes', 'pct'),
    ];
  });
  return {
    status: 'ok',
    config: {
      version: value.version,
      service: value.service,
      baseUrl: value.base_url ?? null,
      scenarios: value.scenarios.map(({ id, path, label }, index) => ({
        ...{ id, path, label: label ?? path },
        line: lineOf(['scenarios', index, 'id']),
      })),
      runs: value.runs,
      profiles: value.profiles,
      passes: [...new Set(value.passes)],
      referenceModel: value.reference_model,
      noiseFloor: 'auto',
      rules,
      check: { blockMergeOn: value.check.block_merge_on, annotateFiles: value.check.annotate_files },
    },
  };
}
