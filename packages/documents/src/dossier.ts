import { z } from 'zod';
import {
  BUDGET_METRIC_ID,
  BudgetMetricKey,
  CachePass,
  METRIC_UNIT,
  ThrottleProfile,
  type BudgetConfig,
} from '@balise/schemas';
import { day, flag, notationOf, readFilled, refuse, rule, text, version, type FileIssue } from '@balise/budgets';
import { catalogs, type Locale } from '@balise/i18n';

// dossier.yml holds what no measurement says: who hands the document over, to
// whom, and what was signed.

export const DOSSIER_FILE = 'dossier.yml';

export interface WrittenCommitment {
  id: string;
  /** the wording the parties agreed on, printed as it is. */
  text: string;
  /** a page of balise.yml, by its id. */
  page: string;
  metric: BudgetMetricKey;
  profile: ThrottleProfile;
  pass: CachePass;
  threshold: number;
  /** null for a proposal, which has no contractual state. */
  signedOn: string | null;
}

const commitment = ({ scenarios, profiles, passes }: BudgetConfig) =>
  z
    .strictObject({
      id: text.refine((written) => /^[a-z0-9][a-z0-9-]*$/.test(written), rule('id')),
      text,
      page: text.refine((written) => scenarios.some(({ id }) => id === written), rule('page')),
      metric: BudgetMetricKey,
      at_most: text,
      /** the first of balise.yml when they are left out. */
      profile: ThrottleProfile.default(profiles[0]!),
      pass: CachePass.default(passes[0]!),
      signed_on: day.optional(),
    })
    .transform(({ at_most, signed_on, ...written }, context): WrittenCommitment => {
      const { parse, example } = notationOf(METRIC_UNIT[BUDGET_METRIC_ID[written.metric]]);
      const threshold = parse(at_most);
      if (threshold === null) return refuse(context, 'quantity', { value: at_most, example }, ['at_most']);
      if (threshold === 0) return refuse(context, 'aboveZero', {}, ['at_most']);
      if (!profiles.includes(written.profile) || !passes.includes(written.pass)) {
        return refuse(context, 'combination', { value: written.page }, ['page']);
      }
      return { ...written, threshold, signedOn: signed_on ?? null };
    });

const perKilowattHour = text.transform((written, context) =>
  /^\d+(\.\d+)?$/.test(written) && Number(written) > 0 ? Number(written) : refuse(context, 'quantity', { example: 56 }),
);

const dossierFile = (config: BudgetConfig) =>
  z.strictObject({
    version,
    /** made up to show what the documents look like. they say so on the first page. */
    example: flag.default(false),
    supplier: text,
    buyer: text,
    tender: text.optional(),
    contract: z.strictObject({ reference: text, clause: text.optional() }).optional(),
    hosting: z
      .strictObject({ provider: text, renewable: flag.default(false), checked_on: day.optional(), source: text.optional() })
      .refine((hosting) => !hosting.renewable || (hosting.checked_on !== undefined && hosting.source !== undefined), {
        ...rule('renewable'),
        path: ['renewable'],
      })
      .optional(),
    grid: z.strictObject({ gco2e_per_kwh: perKilowattHour, zone: text, source: text }).optional(),
    commitments: z
      .array(commitment(config))
      .superRefine((all, context) => {
        all.forEach(({ id }, index) => {
          if (all.findIndex((other) => other.id === id) !== index) refuse(context, 'taken', { value: id }, [index, 'id']);
        });
      })
      .default([]),
    declaration: z.strictObject({ entity: text, contact: text }).optional(),
    /** where the supplier serves the page that checks a document. */
    verify_at: z.url({ protocol: /^https?$/ }).optional(),
  });

export type Dossier = z.infer<ReturnType<typeof dossierFile>>;

export type DossierResult = { status: 'ok'; dossier: Dossier } | { status: 'invalid'; issues: FileIssue[] };

/** reads dossier.yml, or says everything that is wrong with it. */
export function readDossier(source: string, config: BudgetConfig, locale: Locale): DossierResult {
  const file = readFilled(source, DOSSIER_FILE, dossierFile(config), locale);
  return file.status === 'ok' ? { status: 'ok', dossier: file.value } : file;
}

/** the file to fill in. what is left empty is refused with its line, so none of it reaches a document. */
export function dossierTemplate(locale: Locale): string {
  const notes = catalogs[locale].files.dossier;
  return `# ${notes.header}
version: 1
# ${notes.example}
example: false
supplier:
buyer:
# tender: 2026-014
# contract: { reference: 2025-007, clause: 12.3 }
# hosting: { provider: "", renewable: true, checked_on: 2026-01-31, source: "" }
# grid: { gco2e_per_kwh: 56, zone: FR, source: "" }

# ${notes.commitments}
commitments: []
#  - id: accueil-poids
#    text: ""
#    page: accueil
#    metric: bytes
#    at_most: 900KB
#    signed_on: 2026-01-31

# ${notes.declaration}
# declaration: { entity: "", contact: "" }

# ${notes.verifyAt}
# verify_at: https://
`;
}
