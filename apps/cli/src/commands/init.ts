import { join } from 'node:path';
import { CONFIG_FILE } from '@balise/budgets';
import { ANSWERS_FILE, answersTemplate, DOSSIER_FILE, dossierTemplate, packReference } from '@balise/documents';
import { fill, type Catalog } from '@balise/i18n';
import { rgesn2024v2 as pack } from '@balise/rule-packs';
import { UsageError, type Session } from '../io.js';
import { slug, writeNew } from '../workspace.js';

export type InitFile = 'config' | 'dossier' | 'answers';

/** writes one of the three files people fill in, never over one that is there. */
export async function init(
  session: Session,
  folder: string,
  options: { file: InitFile; url?: string; service?: string },
): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.init;
  const { name, text, next } = {
    config: () => ({ name: CONFIG_FILE, text: configTemplate(t, options), next: strings.written }),
    dossier: () => ({ name: DOSSIER_FILE, text: dossierTemplate(locale), next: strings.dossier }),
    answers: () => ({ name: ANSWERS_FILE, text: answersTemplate(pack, locale), next: strings.answers }),
  }[options.file]();
  const file = join(folder, name);
  await writeNew(session, file, text);
  io.out(fill(next, { file, count: pack.criteria.length, pack: packReference(pack) }));
  return 0;
}

function configTemplate(t: Catalog, options: { url?: string; service?: string }): string {
  if (options.url !== undefined && !/^https?:$/.test(URL.parse(options.url)?.protocol ?? '')) {
    throw new UsageError(fill(t.cli.errors.badAddress, { address: options.url }));
  }
  const address = new URL(options.url ?? 'http://localhost:3000');
  const notes = t.cli.init.template;
  return `# ${notes.header}
version: 1
service: ${options.service === undefined ? slug(address.hostname) : JSON.stringify(options.service)}
base_url: ${address.origin}

scenarios:
  - id: ${address.pathname === '/' ? 'accueil' : slug(address.pathname)}
    path: ${address.pathname}

# ${notes.runs}
runs: 5
profiles: [mobile-4g]
passes: [cold]
reference_model: swd@4.0
# ${notes.floor}
noise_floor: auto

# ${notes.budgets}
budgets:
  - scope: ${address.pathname}
    bytes: { warn: 900KB, fail: 1MB }
    requests: { fail: 60 }
  - scope: service
    relative_to_baseline: { warn: +3%, fail: +10% }

check:
  block_merge_on: fail
  annotate_files: true
`;
}
