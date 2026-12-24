import { describe, expect, it } from 'vitest';
import { PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR } from '@balise/measure-core';
import { simulate } from '../study/unchanged.js';

// characterisation, not endorsement. METHODOLOGY.md 11.2 quotes these for
// whoever signs the factor, and `pnpm study:floor` prints the whole table.
describe('two sessions of a page nobody changed', () => {
  const outcomes = simulate({
    shape: 'normal',
    runs: 5,
    factors: [PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR, 2, 3, 4],
    comparisons: 1_500,
    seed: 20_261_224,
  });

  it.each([
    [0, 0.38, 0.47],
    [1, 0.16, 0.24],
    [2, 0.04, 0.08],
    [3, 0.005, 0.03],
  ])('are called a change as often as the methodology says (%s)', (index, low, high) => {
    expect(outcomes[index]!.falseChanges).toBeGreaterThan(low);
    expect(outcomes[index]!.falseChanges).toBeLessThan(high);
  });

  it('trade false changes against real ones: a higher factor hides larger growth', () => {
    const seen = outcomes.map((outcome) => outcome.seenEightInTen);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
});
