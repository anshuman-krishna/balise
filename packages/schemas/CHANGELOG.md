# Changelog

## Versioning

Independent semver, per package. A breaking change takes a major bump and a
migration note in this file saying what to do about it, not just what changed.

Nothing here has been published to npm yet. `0.1.0` is the shape of the first
release, not a release.

## 0.1.0 (unreleased)

First shape of the contracts every other package speaks.

- Branded identifiers: `OrganizationId`, `ProjectId`, `ServiceId`,
  `ScenarioId`, `RunId`, `CriterionId`.
- Metrics, units, and `METRIC_DIRECTION`, which says per metric whether growth
  is harm so that no call site decides that locally.
- `NoiseFloor` as a discriminated union, where the unestablished variant
  carries no value field at all. It had a `scalingFactor` and no longer does.
- `Delta` with `indeterminate` alongside the three verdicts.
- Capture, fingerprint, carbon, criteria, ledger, attribution and budget shapes.
- `formatMeasured` and `formatMeasuredSigned`, so a screen, a pull request
  comment and a PDF cannot render one measurement three ways.
- `RawCapture.unsizedResponses`, for answers the browser cut short without saying
  how much of them arrived. Absent when there are none.
- `CapturedResource.cutShort`, on an answer that ended before its last byte and
  whose `transferredBytes` is what arrived of it.
- `SealedEntry`, a register entry whose payload is withheld and whose link in the
  chain still verifies.
- `BudgetConfig` carries the pages `balise.yml` names (`baseUrl`, `scenarios`,
  `passes`).
- The number formatters take a notation: `en`, or `fr` with a decimal comma and
  `ko`.
