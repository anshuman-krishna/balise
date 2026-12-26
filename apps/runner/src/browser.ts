import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { chromium, type Browser } from 'playwright-core';

/** a port chromium opens for nobody. */
const NOWHERE = 'http://127.0.0.1:9';

/**
 * where chromium on linux gets the dictionary of its spelling checker. nothing
 * turns that off or moves it, so this one name leads nowhere. behind a proxy it
 * has to be on the bypass list as well, or the proxy is asked instead.
 */
export const DICTIONARIES = 'redirector.gvt1.com';

// chrome's prediction, background sync and extensions change what a page does
// between two identical runs, and some of its own services are asked for
// whatever page is open. listed in METHODOLOGY.md section 3.
const LAUNCH_ARGS = [
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-client-side-phishing-detection',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-sync',
  '--no-first-run',
  '--no-default-browser-check',
  '--metrics-recording-only',
  `--gaia-url=${NOWHERE}`,
  `--google-base-url=${NOWHERE}`,
  `--gcm-checkin-url=${NOWHERE}`,
  `--autofill-server-url=${NOWHERE}`,
  `--host-resolver-rules=MAP ${DICTIONARIES} ~NOTFOUND`,
  // the clock on demand only, which nothing does. chromium goes by the last
  // switch of a name, so the feature playwright asks for is repeated.
  '--enable-features=CDPScreenshotNewSurface,NetworkTimeServiceQuerying:FetchBehavior/on-demand-only',
];

/**
 * playwright starts chromium without its sandbox unless told otherwise. a page
 * under measurement runs scripts from whoever its third parties are, so here
 * the sandbox is on and turning it off is a decision someone writes down. a
 * throwaway ci machine without user namespaces is the case for doing that.
 */
export function sandboxed(setting = process.env.BALISE_CHROMIUM_SANDBOX): boolean {
  if (setting === undefined || setting === '' || setting === 'on') return true;
  if (setting === 'off') return false;
  throw new Error(`BALISE_CHROMIUM_SANDBOX is "on" or "off", received "${setting}"`);
}

export interface BrowserOptions {
  /** extra chromium switches, for a caller that has to confine the browser. */
  args?: readonly string[];
  sandbox?: boolean;
}

export class BrowserMissing extends Error {
  override name = 'BrowserMissing';
}

/** the full chromium build: playwright's headless shell omits parts of the network and rendering stack. */
export async function launchBrowser(options: BrowserOptions = {}): Promise<Browser> {
  try {
    return await chromium.launch({
      channel: 'chromium',
      args: [...LAUNCH_ARGS, ...(options.args ?? [])],
      // windows nobody clicked for stay shut, as they do for a visitor. METHODOLOGY.md section 2.
      ignoreDefaultArgs: ['--disable-popup-blocking'],
      chromiumSandbox: options.sandbox ?? sandboxed(),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Executable doesn't exist")) {
      throw new BrowserMissing('the pinned chromium is not installed');
    }
    throw error;
  }
}

/** downloads the one browser build the installed playwright drives. */
export async function installBrowser(): Promise<void> {
  const packageFile = createRequire(import.meta.url).resolve('playwright-core/package.json');
  const cli = join(dirname(packageFile), 'cli.js');
  const child = spawn(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit' });
  const [code] = (await once(child, 'exit')) as [number | null];
  if (code !== 0) throw new Error(`the browser download ended with code ${code}`);
}
