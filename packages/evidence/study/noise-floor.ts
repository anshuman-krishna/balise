// what a rule for the noise floor costs: METHODOLOGY.md 11.2 and ADR 0019 quote it.
//
//   pnpm study:floor             on invented noise, under the assumptions in unchanged.ts
//   pnpm study:floor <register>  on sessions that were measured, of pages nobody changed

import { resolve } from 'node:path';
import { formatMeasured } from '@balise/schemas';
import { openFileRegister } from '@balise/ledger/file';
import { median, NOISE_FLOOR_MIN_HISTORY, NOISE_FLOOR_WINDOW } from '@balise/measure-core';
import { isMeasured, readRegister, readSeries } from '../src/index.js';
import { isChange, RULE_NAMES, RULES, SHAPES, simulate, SIZE, type Outcome, type Shape } from './unchanged.js';

const COMPARISONS = 5_000;
const percent = (value: number) => `${(100 * value).toFixed(1)}%`;
const row = (name: string, cells: readonly string[]) =>
  console.log(name.padEnd(34) + cells.map((cell) => cell.padStart(14)).join(''));

const [folder] = process.argv.slice(2);
if (folder === undefined) onInventedNoise();
else await onRegister(resolve(folder));

function onInventedNoise(): void {
  const shapes = Object.keys(SHAPES) as Shape[];
  for (const history of [NOISE_FLOOR_MIN_HISTORY, NOISE_FLOOR_WINDOW]) {
    const outcomes = [3, 5, 9].map((runs) => ({
      runs,
      byShape: shapes.map((shape) => ({
        shape,
        found: simulate({ shape, runs, history, comparisons: COMPARISONS, seed: 20_261_224 }),
      })),
    }));
    const print = (title: string, pick: (outcome: Outcome) => number) => {
      console.log(`${title}, ${history} earlier sessions, ${COMPARISONS} comparisons each\n`);
      for (const { runs, byShape } of outcomes) {
        row(`${runs} runs a session`, RULE_NAMES);
        for (const { shape, found } of byShape) row(`  ${shape}`, RULE_NAMES.map((rule) => percent(pick(found[rule]))));
        console.log('');
      }
    };
    print('two sessions of a page nobody changed: how often a rule calls that a change', (one) => one.falseChanges);
    print(`the growth called a regression 8 times in 10, where the noise is ${percent(SIZE)}`, (one) => one.seenEightInTen);
  }
}

async function onRegister(path: string): Promise<void> {
  const register = openFileRegister(path);
  const owner = await register.owner();
  if (owner === undefined) throw new Error(`no register in ${path}`);
  console.log('every two sessions of one page: how often a rule calls the difference a change.');
  console.log('it means something only where the page did not change between them.\n');
  row('', RULE_NAMES);

  for (const { scenario, sessions } of readSeries(readRegister(await register.read(owner)))) {
    const history = sessions.filter(isMeasured).map((session) => session.reading.aggregate);
    console.log(`\n${scenario.label}, ${scenario.profile}, ${history.length} sessions`);
    if (history.length < NOISE_FLOOR_MIN_HISTORY) continue;
    for (const { metricId, unit } of history[0]!.metrics) {
      const metrics = history.map((session) => session.metrics.find((metric) => metric.metricId === metricId)!);
      const medians = metrics.map((metric) => metric.median);
      const show = (value: number) => formatMeasured(value, unit);
      const pairs = metrics.flatMap((before, index) => metrics.slice(index + 1).map((after) => ({ before, after })));
      const rates = RULE_NAMES.map((rule) => {
        const floor = RULES[rule](history, metricId);
        return percent(pairs.filter(({ before, after }) => isChange(before, after, floor)).length / pairs.length);
      });
      row(`  ${metricId}`, rates);
      console.log(`    ${show(Math.min(...medians))} to ${show(Math.max(...medians))}, middle ${show(median(medians))}`);
    }
  }
}
