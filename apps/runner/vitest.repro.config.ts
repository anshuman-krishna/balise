import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['repro/**/*.test.ts'],
    // a hundred page loads through a real browser, in one setup hook.
    hookTimeout: 1_800_000,
    // named, because some environments default to one that hides the table.
    reporters: ['default'],
  },
});
