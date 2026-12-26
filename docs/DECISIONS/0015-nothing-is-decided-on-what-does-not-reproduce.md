# 0015. Nothing is decided on a metric that does not reproduce

- **Status**: Accepted. What the suite expects of script time is superseded by [0023](0023-what-reproduces-is-read-from-many-runs.md)
- **Date**: 2026-12-25
- **Area**: statistics

## Context

The reproducibility suite calls script time changed on a page nobody touched, in
7 comparisons of 20 one time and in 17 the next (`docs/METHODOLOGY.md`, 11.1).
Every surface that judged it added a note saying that the verdict was not
evidence.

The verdict was still there, and it was read first. A table in the tender annex
said "high" in green on the line that also said "does not reproduce yet". Both
were computed correctly. Confidence measures how close five runs in a row are to
each other, and five runs in a row can agree on a figure that the next session
does not find again.

## Decision

For the metrics in `NOT_REPRODUCIBLE`, which today is `js_execution_ms` alone:

- a figure has its median and its spread, and `confidence` is `null`. The type
  makes every place that prints a grade say what it prints instead;
- no noise floor is shown, because a difference larger than it proves nothing;
- a limit in `balise.yml` is `non_evalue`, with the reason `not-reproducible`. It
  cannot hold a merge back, and it cannot let the check turn green either;
- a commitment is neither held nor exceeded. It is not settled;
- a comparison of two sessions is `indeterminate`.

`classifyDelta` and `gradeConfidence` still answer when they are asked. The
reproducibility suite asks them, and its test for script time is expected to
fail. The day it passes, the suite turns red and this list gets shorter.

## Consequences

- Anyone who set a limit on script time loses it. The check says so on the line
  that sets it.
- A check with such a limit is neutral at best, as with any other limit that was
  not evaluated.
- Documents drawn before this change say something else about script time. They
  carry the number of the template that drew them, and it went up.

## Alternatives considered

**Keeping the verdict and making the note louder.** Two statements that
contradict each other do not become one by changing their size.

**Leaving script time out.** It is measured, and its spread is information.
Hiding it would also hide that the method has something left to solve.
