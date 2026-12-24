import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // one suite builds a real repository, a git process at a time.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
