import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // the pdf tests start the real browser, and a busy machine takes its time over that.
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
