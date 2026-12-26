# 0023. What reproduces is read from many runs

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: statistics

## Context

[0015](0015-nothing-is-decided-on-what-does-not-reproduce.md) gives script time no
verdict, and left it to the reproducibility suite to change that. Its test for
script time had to fail, and the day it passed the list was to get shorter.

Under the floor of [0019](0019-the-noise-floor-is-the-spread-of-the-last-sessions.md)
one run of the suite can go either way. A machine that does nothing else may give
the same verdict twenty times. The laptop of METHODOLOGY.md 11.2 calls a page that
nobody changed a change in 26% to 32% of the pairs. A test that has to fail is then
red by luck, and one lucky run would hand script time its verdict back on every
machine there is.

## Decision

The suite asserts the same verdict and the same grade, every time, for each metric
that is not in `NOT_REPRODUCIBLE`. About those that are it asserts nothing. It
reports the figures of all six, on GitHub as a notice on the page of the run.

A metric leaves the list when the suite has run fifteen times on GitHub's machine and
fifteen times on a laptop somebody is working on, and fewer than one comparison in a
hundred was called a change on each. That is 300 comparisons a machine, held to the
rate 0019 names for every other metric.

## Consequences

- Script time stays on the list, whatever GitHub's machine says next. The laptop is
  far from the limit.
- Nothing turns red on the day script time could leave the list. Somebody has to
  read the notices, and write the figures into METHODOLOGY.md 11.1.
- A failure of the suite says on the same page which metric it was about. Until now
  that was in a log only people who are signed in can open.

## Alternatives considered

**Keeping the test that has to fail and running it again when it passes.** That
is a coin tossed until it falls the right way.

**Judging script time on quiet machines only.** A session would have to prove that
its machine was quiet, and nothing in a fingerprint does. The pinned image of section
3 might, once there is one.
