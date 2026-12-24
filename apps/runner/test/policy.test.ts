import { describe, expect, it } from 'vitest';
import { MINIMUM_RUNS } from '@balise/measure-core';
import { DEFAULT_RUNS, resolveRunCount } from '../src/policy.js';

describe('resolveRunCount', () => {
  it('defaults to five runs per scenario', () => {
    expect(resolveRunCount()).toBe(DEFAULT_RUNS);
    expect(DEFAULT_RUNS).toBe(5);
  });

  it('allows configuring up', () => {
    expect(resolveRunCount(20)).toBe(20);
  });

  it('refuses to go below the minimum', () => {
    expect(resolveRunCount(MINIMUM_RUNS)).toBe(MINIMUM_RUNS);
    expect(() => resolveRunCount(MINIMUM_RUNS - 1)).toThrow(/at least 3/);
    expect(() => resolveRunCount(1)).toThrow();
  });

  it('refuses a fractional run count', () => {
    expect(() => resolveRunCount(4.5)).toThrow(/whole number/);
  });
});

