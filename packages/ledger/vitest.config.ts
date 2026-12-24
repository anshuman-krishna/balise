import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // the file register is tested on a real disk, one test with two processes.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
