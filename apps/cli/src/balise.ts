import { tooOld } from './node-version.js';

// an older node fails while it loads the rest, so the rest is loaded after this.
const refusal = tooOld(process.versions.node);
if (refusal === null) {
  await import('./main.js');
} else {
  console.error(refusal);
  process.exitCode = 2;
}
