# 0020. A grade says how far another session could lie

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: statistics

## Context

Confidence was graded on the MAD of the session's own runs: high up to 5% of the
median, medium up to 15%. It had the blind spot the floor had
([0019](0019-the-noise-floor-is-the-spread-of-the-last-sessions.md)). A page that
sends a video to one visitor in four has a MAD of zero most of the time, and was
graded high in the sessions that got the video and in those that did not.

The two limits had no meaning a reader could use. "MAD at or below 5% of the
median" does not say what to expect of the next measurement.

## Decision

A figure is graded on the wider of two spreads: that of its own runs, and the
noise floor of the page. Up to 5% of the median is high, from five runs on. Up to
15% is medium. Beyond that it is low, and it is low without a floor
([0005](0005-confidence-requires-a-floor.md)).

So "high" says that another session would be expected within a twentieth of the
figure, and "medium" within about a seventh.

## Consequences

- Grades are stricter. A page whose runs stray by 3% was high and is medium.
- A calm session on a restless page is no longer high.
- The MAD stays beside every figure. It describes the runs of one session, and it
  no longer promises anything about the next.

## Alternatives considered

**Grading on the floor alone.** A session whose own runs lie far apart would keep
the grade of the calm ones before it.
