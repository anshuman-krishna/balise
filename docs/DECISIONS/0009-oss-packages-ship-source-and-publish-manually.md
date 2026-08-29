# 0009. The OSS packages ship source alongside their build, and release is manual

- **Status**: Accepted
- **Date**: 2026-08-21
- **Area**: platform

## Context

The competitive position (operating manual section 1) is not the most accurate
measurement on the market — Greenspector wins that argument on real hardware,
permanently. It is the most **defensible**: reproducible, multi-model,
uncertainty-explicit, chained to tamper-evident evidence. The mechanism for that
claim is that `measure-core`, `carbon-models`, `criteria-engine`, `rule-packs`,
and the `schemas` they all depend on, are Apache-2.0, so a sceptical auditor can
read every line that produced a number rather than take a vendor's word for it.

None of the five could have been published. There was no `LICENSE` file behind a
`license: "Apache-2.0"` field, no `files` allowlist (a publish would have shipped
tests and fixtures alongside the source), no build (the `exports` map pointed at
`./src/index.ts`, which resolves inside this workspace through a symlink and
resolves nowhere for an outside consumer), and nothing that would have caught any
of it drifting back out of that state after a future change.

A second, related problem: nothing stopped a "pure function, no IO" package from
quietly reading a clock or a random number. `measure-core`'s whole credibility
argument is that it is deterministic given its inputs; a `Date.now()` or a
`Math.random()` anywhere in it would make every downstream reproducibility claim
false in a way review alone is not reliable at catching.

## Decision

**A published package ships its compiled output and its own source side by
side, and a mechanical check — not a review — is what allows it to publish at
all.**

- Five packages publish, not four: `@balise/schemas` joins the other four
  because they all depend on it, and four readable packages resting on an
  unreadable fifth is exactly the black box the licence exists to prevent.
- The tarball contains `dist/` (what a consumer's bundler actually resolves)
  **and** `src/` (what the licence's claim requires be readable), plus
  `LICENSE`, `README.md`, `CHANGELOG.md` and `package.json`. Tests and fixtures
  are excluded. This roughly doubles tarball size on purpose: the argument is
  "you can read this", and `npm install` should be sufficient to do that,
  without a separate clone. Shipping `src` also keeps source maps resolving.
- `publishConfig` swaps the `exports` map at pack time only. Inside the
  workspace, every package keeps resolving a sibling to `src` through a pnpm
  symlink; the published tarball resolves to `dist`. Verified by inspecting what
  `pnpm pack` actually rewrites (`exports`, `main`, `types`, and
  `workspace:*` version ranges) rather than trusting the config to do it.
- `scripts/check-package-surface.mjs` is the mechanical gate, run in CI on every
  push and by `pnpm check:packages` locally. It fails a package that is missing
  its LICENSE, README or CHANGELOG (or has one not listed in `files`), that is
  missing `repository`, `homepage`, `bugs`, `files`, `publishConfig`,
  `description` or a `build` script, whose `publishConfig` does not point at
  built types, that imports a runtime dependency outside a two-entry allowlist,
  that imports an undeclared package or any `node:` builtin, or that calls
  `fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, `process.env`, `Date.now`,
  `new Date()` or `Math.random` anywhere in its source. The last group is
  invariant 12's reproducibility promise ("rule packs and carbon models are
  versioned and pinned") written as a grep rather than left to a reviewer's
  attention on every future PR.
- `scripts/verify-standalone.mjs` packs the five, installs the tarballs into an
  empty directory with no workspace symlinks, and runs them there. It asserts
  the **refusals**, not just the happy path: no history gives no floor, no floor
  gives `indeterminate` confidence and a `NoiseFloor` with no `value` to read,
  and an unsigned rule pack answers nothing. A package that only degrades
  honestly inside the monorepo is not actually degrading honestly.
- Releasing is a manual, `workflow_dispatch`-only GitHub Actions job, defaulting
  to a dry run, that runs lint, typecheck, tests, the build, the surface check,
  the dependency audit and the standalone install before it is allowed to
  publish anything.

## Consequences

- A dependency added to any of the five packages is a deliberate, reviewed act:
  the allowlist has two entries, and a third requires changing the check itself.
- A source file in these packages can never call `fetch`, read `process.env`, or
  read the clock, full stop — including in a future refactor nobody thinks to
  re-review for this specific property, because CI reads it every time.
- The tarball is measurably larger than a `dist`-only publish would produce.
  Accepted: the whole point is that installing it is enough to audit it.
- Publishing is gated on a human running the workflow, which means the
  packages cannot go out faster than someone decides they are ready — and,
  concretely, they have not gone out at all yet. `0.1.0` in each `package.json`
  is the shape of a first release, not a release: nothing is on npm, no
  `NPM_TOKEN` secret exists, and publishing waits on METHODOLOGY v1 being in
  force, so that what ships under the methodology's name is bound to a version
  that has actually been signed off.
- `scripts/**/*.mjs` (the surface check and the standalone verifier, which are
  build tooling, not part of any published package) gained an inline ESLint
  `globals` block for the six Node globals they need, rather than a `globals`
  devDependency. A one-line inline list was judged not worth a supply-chain
  entry for six names.

## Alternatives considered

**Publish `dist` only, and point the OSS README at the GitHub repository for
anyone who wants to read the source.** This is what most published packages do,
and it was rejected specifically because this product is not most packages: the
entire commercial argument is "read what produced this number", and requiring a
second trip to GitHub (which may not even hold the exact version installed, once
tags and releases diverge) undercuts the argument the licence exists to make.

**Automate publishing on every green `main`.** Rejected on two grounds: it would
put the measurement kernel on npm before a person had decided it was ready, and
unpublishing is not a real fix once a downstream project has installed a bad
version — semver-major and a deprecation notice are the only honest tools
available after the fact, and both are worse than not having published yet.

**Enforce the no-clock, no-random, no-fetch rule by code review convention
instead of a script.** Rejected because it is exactly the kind of property that
degrades under review fatigue: a `Date.now()` added inside a helper three calls
deep from the public API is easy to miss once, and only has to be missed once
for every future reproducibility claim built on that package to become false
without anyone noticing at the time.

**Ship only four packages and leave `@balise/schemas` as an internal,
unpublished dependency, vendored or duplicated into each consumer.** Rejected:
it would mean every "read the source" claim bottoms out in a type definitions
file nobody can actually see, which is the black box by another name.
