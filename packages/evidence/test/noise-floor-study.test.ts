import { describe, expect, it } from 'vitest';
import { NOISE_FLOOR_MIN_HISTORY } from '@balise/measure-core';
import { SHAPES, simulate, SIZE, type Shape } from '../study/unchanged.js';

// METHODOLOGY.md 11.2 names these rates, and `pnpm study:floor` prints the whole
// table. the same seed draws the same noise, so nothing here fails by chance.
const outcome = (shape: Shape, runs: number) =>
  simulate({ shape, runs, history: NOISE_FLOOR_MIN_HISTORY, comparisons: 1_500, seed: 20_261_224 })['in use'];

describe.each(Object.keys(SHAPES) as Shape[])('two sessions of a page nobody changed, %s', (shape) => {
  it('are called a change less than once in a hundred with five runs', () => {
    expect(outcome(shape, 5).falseChanges).toBeLessThan(0.01);
  });

  it('are called one about once in twenty at most with three', () => {
    expect(outcome(shape, 3).falseChanges).toBeLessThan(0.055);
  });
});

it('sees growth of four times the noise, eight times in ten', () => {
  expect(outcome('normal noise', 5).seenEightInTen).toBeLessThan(4 * SIZE);
});
