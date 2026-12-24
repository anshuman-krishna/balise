import { afterEach, describe, expect, it, vi } from 'vitest';
import { sandboxed } from '../src/browser.js';

describe('sandboxed', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps the chromium sandbox unless someone turned it off by name', () => {
    expect(sandboxed('')).toBe(true);
    expect(sandboxed('on')).toBe(true);
    expect(sandboxed('off')).toBe(false);
  });

  it('refuses a setting it does not know rather than picking one', () => {
    expect(() => sandboxed('0')).toThrow(/"on" or "off"/);
  });

  // the variable is stubbed each time: ci sets it, a laptop usually does not.
  it.each([
    [undefined, true],
    ['on', true],
    ['off', false],
  ])('answers for BALISE_CHROMIUM_SANDBOX set to %s with %s', (value, expected) => {
    vi.stubEnv('BALISE_CHROMIUM_SANDBOX', value);
    expect(sandboxed()).toBe(expected);
  });
});
