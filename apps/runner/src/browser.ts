import { chromium, type Browser } from 'playwright-core';

// chrome's prediction, background sync and extensions change what a page does
// between two identical runs. listed in METHODOLOGY.md section 3.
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

/** the full chromium build: playwright's headless shell omits parts of the network and rendering stack. */
export function launchBrowser(options: BrowserOptions = {}): Promise<Browser> {
  return chromium.launch({
    channel: 'chromium',
    args: [...LAUNCH_ARGS, ...(options.args ?? [])],
    chromiumSandbox: options.sandbox ?? sandboxed(),
  });
}
