// measures the site in examples/ for real and keeps what came out as its
// register: twenty-one sessions of the site as it is, which give every page its
// noise floor, the answers, one limit let through, one more session after a page
// got heavier, and the annex drawn from all of it.
//
//   pnpm build && pnpm example [--sessions 21]
//
// that is 330 pages at the speed of a phone, so it takes a while. the old
// register stays until the new one is complete.

import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { sessions: { type: 'string', default: '21' } } });
const root = join(import.meta.dirname, '..');
const example = join(root, 'examples/sevre-et-loire');
const [, port] = /localhost:(\d+)/.exec(await readFile(join(example, 'balise.yml'), 'utf8'));

// inside this repository, so that every session names the commit its site was served from.
await mkdir(join(root, 'testing'), { recursive: true });
const folder = await mkdtemp(join(root, 'testing', 'example-'));

function balise(...argv) {
  console.log(`$ balise ${argv.join(' ')}`);
  const { status } = spawnSync(process.execPath, [join(root, 'apps/cli/dist/balise.mjs'), ...argv], { cwd: folder, stdio: 'inherit' });
  if (status !== 0) throw new Error(`balise ${argv[0]} ended with ${status}`);
}

async function whileServing(version, work) {
  const site = spawn(process.execPath, [join(example, 'site.mjs'), '--port', port, '--version', version], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await once(site.stdout, 'data');
    work();
  } finally {
    site.kill();
  }
  await once(site, 'exit');
}

for (const name of ['balise.yml', 'dossier.yml', 'reponses.yml']) await cp(join(example, name), join(folder, name));
await whileServing('1', () => balise('measure', '--sessions', values.sessions));
balise('attest', '--by', 'C. Morel');
balise(
  ...['override', '--scope', '/actualites', '--metric', 'bytes', '--by', 'C. Morel', '--until', '2027-03-31'],
  ...['--reason', "Le plan du chantier reste en ligne jusqu'à l'ouverture du pont."],
);
await whileServing('2', () => balise('measure'));
balise('document', 'annexe');
balise('verify');

for (const name of ['.balise', 'documents']) {
  await rm(join(example, name), { recursive: true, force: true });
  await cp(join(folder, name), join(example, name), { recursive: true });
}
await rm(folder, { recursive: true });
