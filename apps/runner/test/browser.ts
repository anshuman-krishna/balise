import { launchBrowser } from '../src/browser.js';

/**
 * whether the pinned browser starts here, found out by starting it. the tests
 * that need it are skipped without it, except where BALISE_REQUIRE_BROWSER is
 * set: ci sets it, so a browser that failed to install fails the job.
 */
export async function browserInstalled(): Promise<boolean> {
  try {
    const probe = await launchBrowser();
    await probe.close();
    return true;
  } catch (error) {
    if (process.env.BALISE_REQUIRE_BROWSER === '1') throw error;
    console.warn(
      'the pinned chromium is not installed, so nothing here was measured. install it with: pnpm --filter @balise/runner exec playwright-core install chromium',
    );
    return false;
  }
}
