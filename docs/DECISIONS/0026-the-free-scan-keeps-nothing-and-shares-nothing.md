# 0026. The free scan keeps nothing and shares nothing

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: the free scan

## Context

ADR 0018 settles where the browser of a scan may go. Left open was what a scan costs
everybody else on the server, and what it says about the person who asked.

An address somebody typed can be that of a rival, or of an authority about to publish
a tender. And whoever drives a browser holds in memory what the page makes it say: a
page that prints without end filled the memory of the process that measured it.

## Decision

- **One queue for everybody, one scan at a time, four waiting.** Two measurements side
  by side measure each other. Whoever comes on top is told when to come back. A scan
  has two and a half minutes, and ends with the first run that fails, since a figure
  takes all three.
- **A process of its own for each scan**, with 512 MB and a short list of what it is
  told about the machine. It can run out of memory or hang without the server
  noticing more than a failed scan.
- **Limits by address, by site and by day.** Three scans for one visitor, then one
  every ten minutes. Five for one site, whoever asks. And a number a day for everybody
  together, which the operator has to give: without `--scan` there is no scan.
- **A report is in memory for fifteen minutes at most.** It opens with a random number
  only its visitor was given, who can delete it before. It never reaches the disk, the
  folder the browser worked in goes with the scan, and the log has eight characters of
  the number.
- **Nobody is told of another's scan.** The same address asked for twice is scanned
  twice.

## Consequences

- A visitor may wait, about ten minutes behind four slow pages.
- A page of more than 8 MB does not arrive in the 45 seconds a run has on the line of
  `mobile-4g`, and gets no figure.
- The counts start again when the server does.
- A report cannot be handed on: it is gone before a colleague has read the mail.
  Whoever needs one that lasts measures with `balise measure`.
- The number of scans a day is a guess of whoever runs the server, and says how much
  of the machine strangers may have.

## Alternatives considered

**Giving the second visitor the report of the first.** It would spare a site the
visit. It would also tell that somebody asked for this address a few minutes ago.

**Scanning in the process of the server.** Simpler, and tried first. The page that
prints without end took the server down with it.

**Keeping reports in a register.** A register is evidence, and says who made it, on
which machine. A scan is a first look, made for somebody the server does not know.
