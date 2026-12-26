# 0021. The parameters of the method stand

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: measurement

## Context

Section 12 of the methodology listed eighteen decisions as open, and every
document printed those that weighed on it. A buyer who reads that the parameters
of the measurement profiles are not settled can do nothing with it, and what most
of them lacked was a reason written down.

Three went with the noise floor
([0019](0019-the-noise-floor-is-the-spread-of-the-last-sessions.md)), one with
the grades ([0020](0020-a-grade-says-how-far-another-session-could-lie.md)). This
record is about the rest.

## Decision

The values in use stay, for these reasons.

- **The profiles** keep their numbers. A fingerprint carries the name of a
  profile and not its network, so a number never changes under a name: other
  numbers are another profile. A test holds the table of METHODOLOGY.md section 4.
- **Five runs a session, never fewer than three.** Section 11.2 has what three
  cost.
- **DOM nodes are counted at network idle.** The count at `load` is in the capture
  as well.
- **Response headers count** as transferred. They cross the wire.
- **What the page makes itself does not.** It is not recorded. An address without
  a readable host, in a capture from elsewhere, counts as the service's own.
- **The default grid is 56 gCO2e/kWh**, the average for France that co2.js carried
  in 2024, from Ember's yearly data. Its releases from 0.16.7 to 0.19.0 carry
  44.18. A default that moved with them would change what old sessions are
  estimated at, and the higher figure flatters nobody. `dossier.yml` can name another with its
  source, and every document prints the one it used.
- **SWD 4.0 is the reference model** where `balise.yml` names none. It is the only
  one in the band that knows the grid.
- **Captures are never deleted by the tool.** How long a register is kept is up to
  whoever runs it. It has to outlive the contracts that refer to it.
- **Coverage stays off during a measured run.** With it on, the engine is
  instrumented, and the fingerprint sets such a session apart.
- **The thresholds and the wording of a commitment** belong to whoever signs it,
  in `dossier.yml`. The tool has no default for either.

## Consequences

- Documents no longer end in a list of open questions. They state the method, and
  say that it is a draft.
- The thresholds of the findings (METHODOLOGY.md 1.2) are left out of this record
  and stay provisional. No command and no document uses them.

## Alternatives considered

**Following co2.js for the grid.** The figure would change with an update of a
library, on a date that has nothing to do with the service.

**Asking for a grid in `dossier.yml`.** A supplier who does not know where the
visitors are would have to invent one.
