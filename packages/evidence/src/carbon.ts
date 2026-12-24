import type { Assumption, GridIntensity, ModelInput } from '@balise/schemas';
import { asideModels, assertModelInputs, bandModels, getCarbonModel, type CarbonModel } from '@balise/carbon-models';
import type { Figure } from './figures.js';

export interface CarbonContext {
  grid: GridIntensity;
  /** 1 only where the hosting was checked and found green. */
  greenHostingFactor: 0 | 1;
  /** `id@version`, as balise.yml writes it. */
  referenceModel: string;
}

export interface ModelEstimate {
  id: string;
  version: string;
  specVersion: string;
  /** null for a score-derived model, which is reported by its score. */
  gCO2e: number | null;
  score: number | null;
  grade: string | null;
  assumptions: readonly Assumption[];
}

export interface CarbonEstimate {
  low: number;
  high: number;
  reference: ModelEstimate & { gCO2e: number };
  /**
   * the reference model at the two edges of the floor on transferred bytes:
   * measurement noise carried into the estimate. null where no floor is
   * established.
   */
  noise: { low: number; high: number } | null;
  /** the energy models, which share the band. */
  inBand: ModelEstimate[];
  /** the others, on their own terms. */
  aside: ModelEstimate[];
}

/** the energy model `id@version` names, or an error saying what there is. */
export function referenceModel(name: string): CarbonModel {
  const model = getCarbonModel(name.split('@')[0]!);
  const inBand = bandModels().map((candidate) => `${candidate.id}@${candidate.specVersion}`);
  if (model === undefined || !inBand.includes(name)) {
    throw new Error(`${name} cannot be the reference model. this version carries ${inBand.join(', ')}`);
  }
  return model;
}

/** what one page view costs, by every model. there is no single figure in here to pick. */
export function estimateCarbon(
  figures: Record<'transferred_bytes' | 'request_count' | 'dom_node_count', Pick<Figure, 'median' | 'floor'>>,
  context: CarbonContext,
): CarbonEstimate {
  const input: ModelInput = {
    transferredBytes: figures.transferred_bytes.median,
    // a median over an even number of runs can fall between two counts.
    requestCount: Math.round(figures.request_count.median),
    domNodeCount: Math.round(figures.dom_node_count.median),
    gridIntensity: context.grid,
    greenHostingFactor: context.greenHostingFactor,
  };
  const estimate = (model: CarbonModel): ModelEstimate => {
    assertModelInputs(model, input);
    const output = model.estimate(input);
    return {
      id: model.id,
      version: model.version,
      specVersion: model.specVersion,
      gCO2e: model.method === 'energy' ? output.value : null,
      score: output.score ?? null,
      grade: output.grade ?? null,
      assumptions: model.assumptions,
    };
  };

  const reference = referenceModel(context.referenceModel);
  const at = (transferredBytes: number) =>
    reference.estimate({ ...input, transferredBytes: Math.max(0, transferredBytes) }).value;
  const inBand = bandModels().map(estimate);
  const values = inBand.flatMap((model) => (model.gCO2e === null ? [] : [model.gCO2e]));
  const { floor } = figures.transferred_bytes;

  return {
    low: Math.min(...values),
    high: Math.max(...values),
    reference: { ...estimate(reference), gCO2e: at(input.transferredBytes) },
    noise:
      floor.status === 'established'
        ? { low: at(input.transferredBytes - floor.value), high: at(input.transferredBytes + floor.value) }
        : null,
    inBand,
    aside: asideModels().map(estimate),
  };
}
