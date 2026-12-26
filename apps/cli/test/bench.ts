import type { Io } from '../src/io.js';
import { run } from '../src/run.js';

/** everything the tool touches outside its folder, standing still. */
export const STILL: Io = {
  cwd: '.',
  env: {},
  out: () => {},
  err: () => {},
  progress: () => {},
  now: () => new Date('2026-09-01T08:00:00.000Z'),
  systemLocale: 'en-GB',
  app: '.',
  scanner: { module: '.' },
  stopped: () => Promise.resolve(),
};

/** the tool as a command line runs it, and what it said. */
export async function tool(given: Partial<Io>, argv: readonly string[]): Promise<{ code: number; out: string; err: string }> {
  const [out, err]: [string[], string[]] = [[], []];
  const code = await run(argv, { ...STILL, out: (text) => out.push(text), err: (text) => err.push(text), ...given });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
