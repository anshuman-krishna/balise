import type { LedgerEntry } from '@balise/schemas';
import { append, type LedgerStore } from '@balise/ledger';
import type { Attestation, DocumentIssued, OverridePayload } from '@balise/evidence';
import { around, ORG, scenarioOf, TestRegister } from '@balise/evidence/testing';
import type { Locale } from '@balise/i18n';
import { gatherEvidence, type DocumentEvidence, type DocumentKind, type Period } from '../src/evidence.js';

export const CONFIG = `version: 1
service: Démarches en ligne
base_url: https://sevre-et-loire.example
scenarios:
  - id: accueil
    path: /accueil
    label: Accueil
  - id: acte-naissance
    path: /acte-naissance
    label: Demander un acte de naissance
runs: 5
profiles: [mobile-4g]
passes: [cold]
reference_model: swd@4.0
budgets:
  - scope: service
    bytes: { warn: 850KB, fail: 900KB }
  - scope: /accueil
    requests: { fail: 60 }
`;

export const DOSSIER = `version: 1
example: true
supplier: Atelier Sextant
buyer: Métropole de Sèvre-et-Loire
tender: 2026-DSI-014
contract: { reference: 2025-DSI-007, clause: 12.3 }
hosting: { provider: Hébergeur de l'Ouest }
commitments:
  - id: accueil-poids
    text: "La page d'accueil ne dépasse pas 850 ko transférés."
    page: accueil
    metric: bytes
    at_most: 850KB
    signed_on: 2026-07-01
  - id: acte-requetes
    text: La demande d'acte de naissance ne dépasse pas 45 requêtes.
    page: acte-naissance
    metric: requests
    at_most: 45
declaration:
  entity: Métropole de Sèvre-et-Loire
  contact: numerique@sevre-et-loire.example
`;

const ACCUEIL = { ...scenarioOf('accueil'), label: 'Accueil' };
const ACTE = { ...scenarioOf('acte-naissance'), label: 'Demander un acte de naissance' };

export const TOLERATED: OverridePayload = {
  scope: { kind: 'service' },
  metricId: 'transferred_bytes',
  reason: 'campagne des inscriptions',
  by: 'c. morel',
  expiresAt: '2026-09-15T00:00:00.000Z',
};

export const ISSUED: DocumentIssued = {
  format: 'balise-document/1',
  kind: 'annexe',
  evidence: 'a'.repeat(64),
  files: [{ name: 'annexe.pdf', sha256: 'b'.repeat(64) }],
};

export const answer = (criterionId: string, more: Partial<Attestation> = {}): Attestation => ({
  format: 'balise-attestation/1',
  pack: 'rgesn@2024.2',
  criterionId,
  status: 'conforme',
  attestedBy: 'n. perrin',
  evidenceRefs: [],
  ...more,
});

/**
 * a summer of measurements: enough calm sessions on the home page for a floor,
 * a video that takes it over its limit, and a second page with a short history.
 */
export async function summer(): Promise<TestRegister> {
  const register = new TestRegister();
  for (let index = 0; index < 21; index += 1) await register.measured(ACCUEIL, around(842_000));
  await register.measured(ACTE, around(512_000, 400));
  const mistaken = await register.measured(ACTE, around(90_000));
  await register.measured(ACTE, around(511_000, 400), {
    supersedes: { entryHash: mistaken.entryHash, reason: 'la page était en maintenance' },
  });
  await register.record('budget_override', 'service', TOLERATED);
  await register.record('attestation', '1.1', answer('1.1'));
  await register.record('attestation', '1.2', answer('1.2', { status: 'non_conforme', justification: 'aucune revue à ce jour' }));
  await register.record('report_generated', 'annexe', ISSUED);
  await register.measured(ACCUEIL, around(931_000));
  return register;
}

export const AUGUST: Period = { from: '2026-08-01', to: '2026-08-31' };

export async function evidenceOf(
  register: TestRegister,
  kind: DocumentKind,
  more: { locale?: Locale; config?: string; dossier?: string; period?: Period } = {},
): Promise<DocumentEvidence> {
  return gatherEvidence({
    kind,
    locale: more.locale ?? 'fr',
    tool: 'balise 0.1.0',
    now: new Date('2026-08-31T09:30:00.000Z'),
    period: kind === 'rapport' ? (more.period ?? AUGUST) : null,
    config: more.config ?? CONFIG,
    dossier: more.dossier ?? DOSSIER,
    entries: await register.entries(),
    getCapture: async (digest) => register.captures.get(digest),
  });
}

/** the same entries recorded again, each hash made anew: what someone who holds the whole register can do to it. */
export async function rewrite(entries: readonly LedgerEntry[], into: LedgerStore): Promise<void> {
  for (const { kind, refId, payload, createdAt } of entries) {
    await append(into, { organizationId: ORG, kind, refId, payload }, { now: () => new Date(createdAt) });
  }
}
