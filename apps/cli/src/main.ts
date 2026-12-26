import { join } from 'node:path';
import { run } from './run.js';

const { stderr } = process;

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  out: (text) => console.log(text),
  err: (text) => console.error(text),
  progress: (text) => {
    if (stderr.isTTY) stderr.write(`\r\u001b[K${text ?? ''}`);
  },
  now: () => new Date(),
  systemLocale: process.env.LC_ALL || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale,
  app: join(import.meta.dirname, 'web'),
  scanner: { module: join(import.meta.dirname, 'scan-worker.js') },
  stopped: () =>
    new Promise((resolve) => {
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve());
    }),
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  return 2;
});
