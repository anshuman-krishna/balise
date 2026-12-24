// what a noise floor factor costs, so that whoever signs one can see it.
//
//   pnpm study:floor             on invented noise, under the assumptions in unchanged.ts
//   pnpm study:floor <register>  on sessions that were measured, of pages nobody changed

import { resolve } from 'node:path';
import { formatMeasured, type NoiseFloor } from '@balise/schemas';
import { openFileRegister } from '@balise/ledger/file';
import { computeNoiseFloor, median, medianAbsoluteDeviation } from '@balise/measure-core';
import { isMeasured, readRegister, readSeries } from '../src/index.js';
import { isChange, simulate, type Outcome, type Shape } from './unchanged.js';

const FACTORS = [1.2, 1.5, 2, 2.5, 3, 4, 5];
const percent = (value: number) => `${(100 * value).toFixed(1)}%`;
const row = (name: string, cells: readonly string[]) =>
  console.log(name.padEnd(34) + cells.map((cell) => cell.padStart(8)).join(''));

const [folder] = process.argv.slice(2);
if (folder === undefined) onInventedNoise();
else await onRegister(resolve(folder));

function onInventedNoise(): void {
  const settings: [Shape, number][] = [['normal', 5], ['normal', 9], ['slow tail', 5], ['slow tail', 9]];
  const results = settings.map(([shape, runs]) =>
    simulate({ shape, runs, factors: FACTORS, comparisons: 10_000, seed: 20_261_224 }),
  );
  const print = (title: string, pick: (outcome: Outcome) => number) => {
    console.log(`${title}\n`);
    row('factor', FACTORS.map(String));
    settings.forEach(([shape, runs], index) => row(`${shape} noise, ${runs} runs`, results[index]!.map(pick).map(percent)));
    console.log('');
  };
  print('two sessions of a page nobody changed: how often the rule calls that a change', (one) => one.falseChanges);
  print('the growth called a regression 8 times in 10, when one run strays by 3%', (one) => one.seenEightInTen);
}

async function onRegister(path: string): Promise<void> {
  const register = openFileRegister(path);
  const owner = await register.owner();
  if (owner === undefined) throw new Error(`no register in ${path}`);
  console.log('every pair of sessions of one page: how often the rule calls the difference a change.');
  console.log('it means something only where the page did not change between them.\n');
  row('factor', FACTORS.map(String));

  for (const series of readSeries(readRegister(await register.read(owner)))) {
    const history = series.sessions.filter(isMeasured).map((session) => session.reading.aggregate);
    console.log(`\n${series.scenario.label}, ${series.scenario.profile}, ${history.length} sessions`);
    const steady: string[] = [];
    for (const { metricId, unit } of history[0]?.metrics ?? []) {
      const metrics = history.map((session) => session.metrics.find((metric) => metric.metricId === metricId)!);
      const medians = metrics.map((metric) => metric.median);
      if (new Set(medians).size === 1) {
        steady.push(metricId);
        continue;
      }
      const rates = (floorAt: (factor: number) => NoiseFloor) =>
        FACTORS.map((factor) => {
          const floor = floorAt(factor);
          const pairs = metrics.flatMap((before, index) => metrics.slice(index + 1).map((after) => isChange(before, after, floor)));
          return percent(pairs.filter(Boolean).length / pairs.length);
        });
      const show = (value: number) => formatMeasured(value, unit);
      console.log(`  ${metricId}, ${show(Math.min(...medians))} to ${show(Math.max(...medians))}, middle ${show(median(medians))}`);
      row('    spread inside a session', rates((scalingFactor) => computeNoiseFloor(history, metricId, { scalingFactor })));
      // not what METHODOLOGY.md section 7 says. here to be compared with it.
      row('    spread between sessions', rates((scalingFactor) => ({
        status: 'established',
        metricId,
        unit,
        value: scalingFactor * medianAbsoluteDeviation(medians),
        sampleCount: medians.length,
        scalingFactor,
      })));
    }
    if (steady.length > 0) console.log(`  the same in every session: ${steady.join(', ')}`);
  }
}
