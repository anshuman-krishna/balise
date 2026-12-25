import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONFIG_FILE } from '@balise/budgets';
import { fill } from '@balise/i18n';
import { UsageError, type Session } from '../io.js';
import { slug } from '../workspace.js';

export async function init(session: Session, folder: string, options: { url?: string; service?: string }): Promise<number> {
  const { io, t } = session;
  if (options.url !== undefined && !/^https?:$/.test(URL.parse(options.url)?.protocol ?? '')) {
    throw new UsageError(fill(t.cli.errors.badAddress, { address: options.url }));
  }
  const address = new URL(options.url ?? 'http://localhost:3000');
  const file = join(folder, CONFIG_FILE);
  const notes = t.cli.init.template;
  const text = `# ${notes.header}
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
  try {
    await writeFile(file, text, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new UsageError(fill(t.cli.init.exists, { file }));
  }
  io.out(fill(t.cli.init.written, { file }));
  return 0;
}
