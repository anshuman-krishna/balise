import { z } from 'zod';
import { MetricId, Unit } from './metrics.js';

// the size below which a delta is not a change. computed per metric and per
// scenario from its last sessions, never guessed and never a fixed percentage.
// without enough of them there is no floor, and without a floor no verdict.
export const NoiseFloor = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('established'),
    metricId: MetricId,
    unit: Unit,
    value: z.number().finite().nonnegative(),
    sampleCount: z.number().int().positive(),
  }),
  z.object({
    status: z.literal('insufficient-history'),
    metricId: MetricId,
    sampleCount: z.number().int().nonnegative(),
    requiredCount: z.number().int().positive(),
  }),
]);
export type NoiseFloor = z.infer<typeof NoiseFloor>;
