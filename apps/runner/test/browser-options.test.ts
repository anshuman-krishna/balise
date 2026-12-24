import { describe, expect, it } from 'vitest';
import { sandboxed } from '../src/browser.js';

describe('sandboxed', () => {
  it('keeps the chromium sandbox unless someone turned it off by name', () => {
    expect(sandboxed(undefined)).toBe(true);
    expect(sandboxed('')).toBe(true);
    expect(sandboxed('on')).toBe(true);
    expect(sandboxed('off')).toBe(false);
  });

  it('refuses a setting it does not know rather than picking one', () => {
    expect(() => sandboxed('0')).toThrow(/"on" or "off"/);
  });
});
