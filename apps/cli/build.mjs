import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const common = { bundle: true, platform: 'node', format: 'esm', logLevel: 'warning' };

await build({
  ...common,
  entryPoints: ['src/balise.ts'],
  outfile: 'dist/balise.mjs',
  // old enough to be read by the versions it turns away.
  target: 'node16',
  external: ['./main.js'],
  banner: { js: '#!/usr/bin/env node' },
});
await build({
  ...common,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  target: 'node22',
  // it finds its browser and its own files from where it is installed.
  external: ['playwright-core'],
  define: { BALISE_VERSION: JSON.stringify(version) },
});
