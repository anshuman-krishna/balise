import { readFile, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { packagedFonts } from '@balise/documents/fonts';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const common = { bundle: true, platform: 'node', format: 'esm', outdir: 'dist', logLevel: 'warning' };

/** once it is built, the tool has no packages to take its typefaces from. */
const typefaces = {
  name: 'typefaces',
  setup: ({ onLoad }) =>
    onLoad({ filter: /[\\/]documents[\\/]src[\\/]fonts\.ts$/ }, async () => ({
      contents: `export const packagedFonts = async () => (${JSON.stringify(await packagedFonts())});`,
    })),
};

await rm('dist', { recursive: true, force: true });
await build({
  ...common,
  entryPoints: ['src/balise.ts'],
  outExtension: { '.js': '.mjs' },
  // old enough to be read by the versions it turns away.
  target: 'node16',
  external: ['./main.js'],
  banner: { js: '#!/usr/bin/env node' },
});
await build({
  ...common,
  entryPoints: { main: 'src/main.ts', 'scan-worker': '../runner/src/scan-worker.ts' },
  // what draws and reads a pdf is loaded by the commands that need it.
  splitting: true,
  target: 'node22',
  plugins: [typefaces],
  // it finds its browser and its own files from where it is installed.
  external: ['playwright-core'],
  define: { BALISE_VERSION: JSON.stringify(version), 'process.env.NODE_ENV': '"production"' },
  // react's server half is commonjs, and asks for node's own modules that way.
  // esbuild does not see the names in here, so they are none a module would use.
  banner: { js: "import { createRequire as requireFrom } from 'node:module'; const require = requireFrom(import.meta.url);" },
});
