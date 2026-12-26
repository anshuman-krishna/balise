# 0019. The noise floor is the spread of the last sessions

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: statistics

## Context

The floor was 1.2 times the median of a page's past MADs, from twenty sessions
on. The factor was provisional, and `pnpm study:floor` put a price on it: with
five runs a session it calls 42% of the comparisons of a page nobody changed a
change. A factor of 5 brings ordinary noise under 1%.

No factor helps where a page moves in steps. A page that shows one of three
pictures has sessions in which three runs of five got the same one. Their MAD is
zero, the median still moves by a picture, and 47% of unchanged comparisons are
called a change even at 5. A deviation from the median does not see what fewer
than half of the runs do.

## Decision

The floor of a metric is the spread, heaviest run minus lightest, that three in
four of the page's last sessions stayed within. It is taken from the last twenty
sessions in the same environment, and ten are enough. There is no factor, no
minimum and nothing to set.

It is held to a rate. On a page nobody changed, fewer than one comparison in a
hundred is called a change with five runs a session, and fewer than one in twenty
with three. `packages/evidence/test/noise-floor-study.test.ts` checks both, for
five ways in which a page can move. METHODOLOGY.md 11.2 has the figures.

Three in four, because the middle spread still lets 2.5% through with five runs,
and the widest would let one bad day set the floor for twenty sessions.

## Consequences

- A change has to be larger to be called one. Where runs stray by 3%, growth of
  11% is seen 8 times in 10, against 4% before. More runs do not help: the spread
  grows with them.
- A page that is served the same every time has a floor of zero, and one byte is
  a change on it. That is the usual case for bytes and requests, and it is why
  there is no minimum: it could only hide something.
- A limit starts to count after ten sessions instead of twenty.
- The floor still does not cover what moves between sessions, on purpose. A rule
  that took that in would count every real change as noise until the sessions
  before it have left the window. A metric that moves between sessions on an
  unchanged page is found by the reproducibility suite and gets no verdict at all
  ([0015](0015-nothing-is-decided-on-what-does-not-reproduce.md)). Script time is
  still one: on the measured register the new rule calls 26% to 32% of its
  unchanged pairs a change, where the old one called 67% to 73%.
- A floor is worked out when a register is read and is not stored, so every
  register has the new one as soon as the tool is updated. Documents already
  handed out keep what they say, with the number of the template that drew them.

## Alternatives considered

**A larger factor.** Enough for noise around one value, useless for a page that
picks between files.

**A test between the runs of the two sessions**, such as Mann-Whitney. Five runs
against five can reach p = 0.008, and three against three never get under 0.1, so
three runs could show nothing at all. It would also call a slower machine a
change, since it knows nothing of the page's history.

**A floor written in `balise.yml`.** Someone would raise it on the day a check
fails.
