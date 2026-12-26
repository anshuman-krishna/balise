import type { GridIntensity } from '@balise/schemas';

/** the version of docs/METHODOLOGY.md a session is taken under. */
export const METHODOLOGY_VERSION = '1.0-draft.2';

/** a draft until somebody outside has read it, and every document printed under one says so. */
export const METHODOLOGY_IN_FORCE = false;

/** used where dossier.yml names no grid: Ember's average for France as published in 2024. METHODOLOGY.md section 10. */
export const DEFAULT_GRID: GridIntensity = { gCO2ePerKwh: 56, source: 'declared-default', zone: 'FR' };
