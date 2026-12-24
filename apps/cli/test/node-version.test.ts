import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NEEDED_NODE, tooOld } from '../src/node-version.js';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

describe('the node version', () => {
  it.each(['16.20.2', '20.17.0', '22.1.0', '22.12.9'])('turns %s away in both languages, naming both versions', (running) => {
    const [french, english] = tooOld(running)!.split('\n');
    expect(french).toBe(`balise demande Node ${NEEDED_NODE} ou plus récent, et tourne ici sur ${running}.`);
    expect(english).toBe(`balise needs Node ${NEEDED_NODE} or newer, and is running on ${running}.`);
  });

  it.each(['22.13.0', '22.24.0', '23.0.0', '24.1.0'])('lets %s through', (running) => {
    expect(tooOld(running)).toBeNull();
  });

  it('is the one the package asks for', async () => {
    const { engines } = JSON.parse(await readFile(here('../package.json'), 'utf8')) as { engines: { node: string } };
    expect(engines.node).toBe(`>=${NEEDED_NODE}`);
  });
});

describe('the entry file', () => {
  let folder: string;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'balise-entry-'));
    await build({
      entryPoints: [here('../src/balise.ts')],
      outfile: join(folder, 'balise.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      external: ['./main.js'],
    });
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  // there is no main.js beside it, so it can only answer if it looked first.
  it('says so before it loads anything else', () => {
    const older = `Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '20.17.0' } })`;
    const { status, stderr } = spawnSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(older)}`, join(folder, 'balise.mjs'), 'measure'],
      { encoding: 'utf8' },
    );
    expect(stderr.trim()).toBe(tooOld('20.17.0'));
    expect(status).toBe(2);
  });
});
