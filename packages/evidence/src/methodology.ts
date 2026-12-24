import type { GridIntensity } from '@balise/schemas';

/** the version of docs/METHODOLOGY.md a session is taken under. */
export const METHODOLOGY_VERSION = '1.0-draft';

/** a draft is not in force, and every document printed under one says so. */
export const METHODOLOGY_IN_FORCE = false;

/** used where nobody declared a grid. provisional: METHODOLOGY.md section 12, decision 9. */
export const DEFAULT_GRID: GridIntensity = { gCO2ePerKwh: 56, source: 'declared-default', zone: 'FR' };
