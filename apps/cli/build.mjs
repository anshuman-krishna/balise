import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/balise.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // it finds its browser and its own files from where it is installed.
  external: ['playwright-core'],
  banner: { js: '#!/usr/bin/env node' },
  define: { BALISE_VERSION: JSON.stringify(version) },
  logLevel: 'warning',
});
