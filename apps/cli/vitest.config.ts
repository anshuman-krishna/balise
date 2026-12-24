import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // registers of twenty sessions on a real disk, pages in a real browser: a
    // busy machine takes its time over both, and that is not a failure.
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
