import { MINIMUM_RUNS } from '@balise/measure-core';

/**
 * run-count policy from the measurement contract: five runs per scenario by
 * default, configurable up, never down below three. a single run is never a
 * measurement.
 */
export const DEFAULT_RUNS = 5;

export function resolveRunCount(requested?: number): number {
  if (requested === undefined) {
    return DEFAULT_RUNS;
  }
  if (!Number.isInteger(requested)) {
    throw new Error(`run count must be a whole number, received ${requested}`);
  }
  if (requested < MINIMUM_RUNS) {
    throw new Error(`run count must be at least ${MINIMUM_RUNS}, received ${requested}`);
  }
  return requested;
}
