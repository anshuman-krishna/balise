import type { RawCapture, Sha256 } from '@balise/schemas';
import { medianRunIndex } from '@balise/measure-core';
import type { MeasuredSession } from './figures.js';

/** the capture of the run whose bytes are the median ones. null over an even number of runs, where there is none. */
export function medianRunOf({ value }: MeasuredSession): Sha256 | null {
  const runs = value.runs.map((run) => ({ pass: value.scenario.pass, values: run.values }));
  const index = medianRunIndex(runs, 'transferred_bytes');
  return index === null ? null : value.runs[index]!.capture;
}

/** a path on the measured service, a whole address anywhere else. */
export function resourceName(url: string, { serviceOrigin }: Pick<RawCapture, 'serviceOrigin'>): string {
  const { origin, pathname } = new URL(url);
  const name = origin === serviceOrigin ? pathname : `${origin}${pathname}`;
  return name.length > 70 ? `${name.slice(0, 69)}…` : name;
}

/** the answers that did not arrive whole, each named once however many runs it happened in. */
export function partialAnswers(captures: readonly RawCapture[]): { cutShort: string[]; unsized: string[] } {
  const names = (of: (capture: RawCapture) => readonly { url: string }[]) => [
    ...new Set(captures.flatMap((capture) => of(capture).map(({ url }) => resourceName(url, capture)))),
  ];
  return {
    cutShort: names((capture) => capture.resources.filter((resource) => resource.cutShort)),
    unsized: names((capture) => capture.unsizedResponses ?? []),
  };
}
