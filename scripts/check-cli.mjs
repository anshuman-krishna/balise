// takes the built tool through the whole job, in an empty folder and on the
// site in examples/: measure a page, draw the annex, check it, change one digit
// in it and check it again, hand the register to a server, and have that open
// an address in a browser of its own. nothing else runs what `pnpm build` puts
// in dist/.
//
//   node scripts/check-cli.mjs [--port 3231]

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { port: { type: 'string', default: '3231' } } });
const root = join(import.meta.dirname, '..');
const tool = join(root, 'apps/cli/dist/balise.mjs');
const folder = await mkdtemp(join(tmpdir(), 'balise-built-'));
const env = { ...process.env };
let server;

function balise(expected, ...argv) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [tool, ...argv, '--lang', 'en'], { cwd: folder, env, encoding: 'utf8' });
  console.log(`$ balise ${argv.join(' ')}\n${stdout}${stderr}`);
  assert.equal(status, expected, `balise ${argv[0]} ended with ${status}`);
  return stdout;
}

const site = spawn(process.execPath, [join(root, 'examples/sevre-et-loire/site.mjs'), '--port', values.port], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  await once(site.stdout, 'data');
  balise(0, 'init', '--url', `http://localhost:${values.port}/demarches/acte-naissance`, '--service', 'Démarches');
  await writeFile(join(folder, 'dossier.yml'), 'version: 1\nexample: true\nsupplier: Atelier Sextant\nbuyer: Métropole de Sèvre-et-Loire\n');
  balise(0, 'measure', '--runs', '3');
  balise(0, 'document', 'annexe');
  const [html, pdf] = (await readdir(join(folder, 'documents'))).sort();
  balise(0, 'verify', join('documents', html));
  assert.match(balise(0, 'verify', join('documents', pdf)), /equal to the byte/);

  const page = await readFile(join(folder, 'documents', html), 'utf8');
  const altered = page.replace(/(\d)(\s?ko ± )/u, (_, digit, rest) => `${(Number(digit) + 1) % 10}${rest}`);
  assert.notEqual(altered, page);
  await writeFile(join(folder, 'altered.html'), altered);
  assert.match(balise(1, 'verify', 'altered.html'), /does not hold/);

  const port = String(Number(values.port) + 2);
  const [token] = balise(0, 'token', 'create', '--data', 'data', '--org', 'demarches', '--name', 'check').split('\n');
  server = spawn(process.execPath, [tool, 'serve', '--data', 'data', '--port', port, '--scan', '5'], { cwd: folder, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(server.stdout, 'data');
  Object.assign(env, { BALISE_SERVER: `http://127.0.0.1:${port}`, BALISE_TOKEN: token });
  assert.match(balise(0, 'push'), /which checked/);
  balise(0, 'runs');

  // nobody has this name, so all that leaves the machine is the question for it.
  const scans = `http://127.0.0.1:${port}/api/scans`;
  const asked = await fetch(scans, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"address":"nobody.invalid"}' });
  const { id } = await asked.json();
  let scan = { state: 'waiting' };
  for (const end = Date.now() + 120_000; ['waiting', 'running'].includes(scan.state) && Date.now() < end; await pause(500)) {
    scan = await (await fetch(`${scans}/${id}`)).json();
  }
  assert.equal(scan.state, 'done');
  assert.equal(scan.session.failures.length, 3);
  assert.equal((await fetch(`${scans}/${id}`, { method: 'DELETE' })).status, 204);
  console.log('the built tool does the whole job');
} finally {
  // windows keeps the folder of a program until the program is gone.
  for (const one of [site, server]) if (one?.kill()) await once(one, 'exit');
  await rm(folder, { recursive: true, force: true });
}
