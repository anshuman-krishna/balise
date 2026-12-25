import { z } from 'zod';
import {
  BUDGET_METRIC_ID,
  BudgetMetricKey,
  CachePass,
  METRIC_UNIT,
  ThrottleProfile,
  type BudgetConfig,
} from '@balise/schemas';
import { parseByteSize, parseCount, parsePercent } from '@balise/budgets';
import { catalogs, fill, type Locale } from '@balise/i18n';
import { readFilled, type FileIssue } from './filled-in.js';

// dossier.yml holds what no measurement says: who hands the document over, to
// whom, and what was signed.

const text = z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().min(1));
const day = z.iso.date();

const CommitmentFile = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** the wording the parties agreed on, printed as it is. */
  text,
  /** a page of balise.yml, by its id. */
  page: text,
  metric: BudgetMetricKey,
  at_most: text,
  /** the first of balise.yml when they are left out. */
  profile: ThrottleProfile.optional(),
  pass: CachePass.optional(),
  /** without it the commitment is a proposal, and has no contractual state. */
  signed_on: day.optional(),
});

const DossierFile = z.strictObject({
  version: z.literal(1),
  /** made up to show what the documents look like. they say so on the first page. */
  example: z.boolean().default(false),
  supplier: text,
  buyer: text,
  tender: text.optional(),
  contract: z.strictObject({ reference: text, clause: text.optional() }).optional(),
  hosting: z
    .strictObject({
      provider: text,
      renewable: z.boolean().default(false),
      checked_on: day.optional(),
      source: text.optional(),
    })
    .refine((hosting) => !hosting.renewable || (hosting.checked_on !== undefined && hosting.source !== undefined), {
      path: ['renewable'],
    })
    .optional(),
  grid: z.strictObject({ gco2e_per_kwh: z.number().positive(), zone: text, source: text }).optional(),
  commitments: z.array(CommitmentFile).default([]),
  declaration: z.strictObject({ entity: text, contact: text }).optional(),
  /** where the supplier serves the page that checks a document. */
  verify_at: z.url({ protocol: /^https?$/ }).optional(),
});

export interface WrittenCommitment {
  id: string;
  text: string;
  page: string;
  metric: BudgetMetricKey;
  profile: ThrottleProfile;
  pass: CachePass;
  threshold: number;
  signedOn: string | null;
}

export interface Dossier extends Omit<z.infer<typeof DossierFile>, 'commitments'> {
  commitments: WrittenCommitment[];
}

export type DossierResult = { status: 'ok'; dossier: Dossier } | { status: 'invalid'; issues: FileIssue[] };

const LIMITS = {
  bytes: { parse: parseByteSize, example: '900KB' },
  pct: { parse: parsePercent, example: '30%' },
  count: { parse: parseCount, example: '60' },
  ms: { parse: parseCount, example: '250' },
};

/** reads dossier.yml, or says everything that is wrong with it. */
export function readDossier(source: string, config: BudgetConfig, locale: Locale): DossierResult {
  const rules = catalogs[locale].documents.dossier;
  const file = readFilled(source, 'dossier.yml', DossierFile, locale, () => rules.renewable);
  if (file.status === 'invalid') return file;

  const issues: FileIssue[] = [];
  const commitments = file.value.commitments.map((written, index, all): WrittenCommitment => {
    const refuse = (key: string, message: string) => issues.push({ line: file.lineOf(['commitments', index, key]), message });
    const limit = LIMITS[METRIC_UNIT[BUDGET_METRIC_ID[written.metric]] as keyof typeof LIMITS];
    const threshold = limit.parse(written.at_most) ?? 0;
    const profile = written.profile ?? config.profiles[0]!;
    const pass = written.pass ?? config.passes[0]!;
    if (threshold <= 0) refuse('at_most', fill(rules.limit, { value: written.at_most, example: limit.example }));
    if (all.findIndex((other) => other.id === written.id) !== index) refuse('id', fill(rules.twice, { value: written.id }));
    if (!config.scenarios.some((scenario) => scenario.id === written.page)) {
      refuse('page', fill(rules.page, { value: written.page }));
    } else if (!config.profiles.includes(profile) || !config.passes.includes(pass)) {
      refuse('page', fill(rules.combination, { value: written.page }));
    }
    return {
      ...{ id: written.id, text: written.text, page: written.page, metric: written.metric },
      ...{ profile, pass, threshold, signedOn: written.signed_on ?? null },
    };
  });
  return issues.length > 0
    ? { status: 'invalid', issues }
    : { status: 'ok', dossier: { ...file.value, commitments } };
}

/** the file to fill in. what is left empty is refused with its line, so none of it reaches a document. */
export function dossierTemplate(locale: Locale): string {
  const { template } = catalogs[locale].documents.dossier;
  return `# ${template.header}
version: 1
# ${template.example}
example: false
supplier:
buyer:
# tender: 2026-014
# contract: { reference: 2025-007, clause: 12.3 }
# hosting: { provider: "", renewable: true, checked_on: 2026-01-31, source: "" }
# grid: { gco2e_per_kwh: 56, zone: FR, source: "" }

# ${template.commitments}
commitments: []
#  - id: accueil-poids
#    text: ""
#    page: accueil
#    metric: bytes
#    at_most: 900KB
#    signed_on: 2026-01-31

# ${template.declaration}
# declaration: { entity: "", contact: "" }

# ${template.verifyAt}
# verify_at: https://
`;
}
