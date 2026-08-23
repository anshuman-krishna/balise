/**
 * the run series the register holds: when measurement started, when it last
 * ran, how many times, and which scenario each run measured.
 *
 * this is the only clock the product has. a run entry in the register is one
 * aggregation of five runs at one moment, and every span anything prints is
 * some number of those entries apart. it lives here rather than in a generator
 * because both the register and the measurement canon have to answer from it
 * and neither may read the other: the measurement canon is built first, and
 * the register records what it measured.
 *
 * nothing else is authored. the interval between two runs is the span divided
 * by the runs inside it, and the interval between two runs of one scenario is
 * that multiplied by how much of the rotation it does not hold.
 */

export const RUN_SERIES = {
  /** every retained run, which is what the tender calls "4 812 relevés". */
  count: 4812,
  firstAt: '2026-03-03T09:00:00.000Z',
  lastAt: '2026-08-15T14:02:41.000Z',
  /**
   * the profile the whole service is measured on. the register used to
   * alternate `mobile-4g` and `desktop-fibre` by run parity, which put the two
   * runs the comparison holds in different environments and made a comparison
   * invariant 3 forbids.
   */
  profile: 'mobile-4g',
  /**
   * the order the runner takes the service's scenarios in.
   *
   * `/demarches/acte-naissance` holds every other slot because it is the
   * transactional path: the one the budgets gate and the one the pull request
   * check runs on. that is also what makes the three runs the product cites
   * (#4612, #4790, #4812) runs of it. under the plain three-scenario rotation
   * this replaces, two of those three were recorded against a different page
   * than the screens showing them say they measured.
   */
  rotation: [
    '/accueil',
    '/demarches/acte-naissance',
    'journey:demande-acte',
    '/demarches/acte-naissance',
    '/actualites',
    '/demarches/acte-naissance',
  ],
} as const;

export type RegisterScenario = (typeof RUN_SERIES.rotation)[number];

const FIRST = Date.parse(RUN_SERIES.firstAt);
const LAST = Date.parse(RUN_SERIES.lastAt);

/** ms between two consecutive runs, whatever scenario each one measured. */
export function runInterval(): number {
  return (LAST - FIRST) / (RUN_SERIES.count - 1);
}

/** ms for one full pass through the rotation. */
export function cycleInterval(): number {
  return runInterval() * RUN_SERIES.rotation.length;
}

/** the moment run #n was recorded. run #1 is the first, run #count the last. */
export function runAt(number: number): Date {
  if (!Number.isInteger(number) || number < 1 || number > RUN_SERIES.count) {
    throw new Error(`the register holds no run #${number}`);
  }
  return new Date(FIRST + Math.round(((LAST - FIRST) * (number - 1)) / (RUN_SERIES.count - 1)));
}

/** which scenario run #n measured, from the rotation rather than from parity. */
export function scenarioOfRun(number: number): RegisterScenario {
  if (!Number.isInteger(number) || number < 1 || number > RUN_SERIES.count) {
    throw new Error(`the register holds no run #${number}`);
  }
  return RUN_SERIES.rotation[(number - 1) % RUN_SERIES.rotation.length]!;
}

/** how many slots of one rotation a scenario holds. */
function slotsOf(scenario: RegisterScenario): number {
  return RUN_SERIES.rotation.filter((slot) => slot === scenario).length;
}

/**
 * ms between two runs of one scenario. the rotation is even, so this is the
 * cycle divided by the slots the scenario holds in it.
 */
export function cadenceOf(scenario: RegisterScenario): number {
  const slots = slotsOf(scenario);
  if (slots === 0) throw new Error(`the rotation never measures ${scenario}`);
  return cycleInterval() / slots;
}

/** the highest run number that measured this scenario. */
export function latestRunOf(scenario: RegisterScenario): number {
  for (let number = RUN_SERIES.count; number >= 1; number -= 1) {
    if (scenarioOfRun(number) === scenario) return number;
  }
  throw new Error(`the register holds no run of ${scenario}`);
}

/** the run of a scenario immediately before a given run. */
export function previousRunOf(scenario: RegisterScenario, before: number): number {
  for (let number = before - 1; number >= 1; number -= 1) {
    if (scenarioOfRun(number) === scenario) return number;
  }
  throw new Error(`the register holds no run of ${scenario} before #${before}`);
}

/** the days a span covers, rounded, for a label that states one. */
export function spanDays(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}
