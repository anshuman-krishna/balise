# Changelog

## Versioning

Independent semver, per package. A breaking change takes a major bump and a
migration note in this file saying what to do about it, not just what changed.

Nothing here has been published to npm yet. `0.1.0` is the shape of the first
release, not a release.

Any change to statistics, the noise floor or delta classification is a change to
what the product will say about a customer's history. Those changes carry an ADR
in `docs/DECISIONS/` as well as an entry here.

## 0.1.0 (unreleased)

- `extractMetrics`, `summariseResources` and `findings` over a raw capture.
- `aggregateRuns`: median and median absolute deviation. There is no function
  here that returns a mean.
- `computeNoiseFloor`: the spread that three of the last twenty sessions in four
  stayed within, from ten sessions on. It was 1.2 times the median of past MADs,
  with the factor as an option (ADR 0019).
- `classifyDelta`: the one implementation of "a delta below the floor is not a
  change".
- `gradeConfidence`, on the wider of a session's spread and the floor (ADR 0020).
  `ConfidenceContext.noiseFloor` is **required**. It was optional once, and a
  scenario with no history graded high for eleven weeks.
- `unusedBytesFromCoverage`, which resolves V8's nested ranges and refuses
  rather than approximating when offsets fall outside the text.
- A finding may carry a `ReferencePosition`, which is a percentile computed
  elsewhere and handed in. This package holds no corpus of its own.
- `MINIMUM_RUNS`, the three runs below which there is no aggregate. The runner and
  the budget file each had their own copy.
- `NOT_REPRODUCIBLE`, the metrics whose verdicts are not evidence yet. Script time
  is on it.
