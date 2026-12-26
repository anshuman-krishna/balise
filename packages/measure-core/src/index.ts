export { median, medianAbsoluteDeviation } from './statistics.js';
export { extractMetrics } from './extract.js';
export { isThirdParty, originOf } from './origin.js';
export {
  summariseOrigins,
  combineOrigins,
  type OriginGroup,
  type OriginSummary,
  type OriginCombination,
  type Party,
} from './origins.js';
export {
  summariseResources,
  coverageApplies,
  type ResourceGroup,
  type ResourceSummary,
} from './resources.js';
export {
  findings,
  PROVISIONAL_FINDING_THRESHOLDS,
  type Finding,
  type FindingEvidence,
  type FindingId,
  type FindingSeverity,
  type FindingShare,
  type FindingThreshold,
  type FindingThresholds,
  type FindingsInput,
  type FindingsResult,
  type ReferencePosition,
  type ShareBasis,
  type WithheldFinding,
} from './findings.js';
export {
  executedRanges,
  unusedBytes,
  unusedBytesFromCoverage,
  type CoverageFunction,
  type SourceRange,
} from './coverage.js';
export { aggregateRuns, getAggregatedMetric, medianRunIndex, MINIMUM_RUNS } from './aggregate.js';
export {
  computeNoiseFloor,
  NOISE_FLOOR_MIN_HISTORY,
  NOISE_FLOOR_SHARE,
  NOISE_FLOOR_WINDOW,
  NOT_REPRODUCIBLE,
  spreadOf,
} from './noise-floor.js';
export { classifyDelta } from './classify-delta.js';
export { gradeConfidence, CONFIDENCE_THRESHOLDS, type ConfidenceContext } from './confidence.js';
export {
  UNPINNED,
  buildFingerprint,
  isAuditable,
  fingerprintDifferences,
  fingerprintsMatch,
  summariseFingerprints,
  varyingFields,
  sharedValue,
  type FieldAgreement,
  type FingerprintInput,
  type FingerprintSummary,
} from './fingerprint.js';
