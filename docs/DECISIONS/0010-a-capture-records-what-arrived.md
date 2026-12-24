# 0010. A capture records what arrived

- **Status**: Accepted
- **Date**: 2026-12-24
- **Area**: measurement

## Context

The first runs with a real browser under the tests showed the capture writing
down things that had not happened: a script time of zero for every page, the full
declared length of downloads the page had cancelled, zero bytes for a response
whose size could not be read. It also kept query strings, and a capture outlives
the contract it supports and travels inside the documents.

Each came from filling a gap with a plausible value.

## Decision

- A quantity the browser does not report is an error, or is listed as missing. It
  is never a zero and never a neighbouring figure.
- Bytes are the bytes received. For a redirect or a cancelled answer they come
  from the protocol events, because the library reports the declared length there.
- An answer cut short inside another site's frame is listed in
  `unsizedResponses`. The byte figures of that capture are a floor.
- Addresses enter the record without query, fragment or credentials.
- Script time is the wall-clock `ScriptDuration` of the measured load, read on the
  session that enabled it. The warm pass is measured in a second tab.

## Consequences

- Script time is a real figure for the first time, and it does not pass the
  reproducibility test (METHODOLOGY.md 11.1). It passed before because zero
  equals zero.
- Two resources that differ only by query string share an address in the record.
  A comparison sees one resource requested twice.
- A document can no longer show which signed address was fetched.
- Existing captures cannot be repaired. METHODOLOGY.md 1.3 says what they got
  wrong.

## Alternatives considered

**Thread time instead of wall-clock time.** It ignores other processes on the
machine. It also ignored the emulated processor slowdown, 30 ms instead of 96 ms
under the 4x rate, so it would have measured another device than the profile
names.

**Failing the run when one size is missing.** Every page with a cancelled video in
a frame would become unmeasurable, for a figure that can be stated as a floor.

**A short digest in place of the query string.** It keeps resources apart, and it
lets someone confirm a guess about a value that was meant to be left out.
