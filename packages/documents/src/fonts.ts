import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Fonts } from './style.js';

const FILES: Record<keyof Fonts, string> = {
  archivo: '@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2',
  publicSans: '@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2',
  martianMono: '@fontsource-variable/martian-mono/files/martian-mono-latin-wght-normal.woff2',
};

/** the three faces from the packages they come in. */
export async function packagedFonts(): Promise<Fonts> {
  const { resolve } = createRequire(import.meta.url);
  const read = async (file: string) => (await readFile(resolve(file))).toString('base64');
  const [archivo, publicSans, martianMono] = await Promise.all([
    read(FILES.archivo),
    read(FILES.publicSans),
    read(FILES.martianMono),
  ]);
  return { archivo, publicSans, martianMono };
}
