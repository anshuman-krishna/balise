# 0017. The browser asks for nothing of its own

- **Status**: Accepted
- **Date**: 2026-12-25
- **Area**: measurement

## Context

The pinned browser was put behind a proxy that writes down every host it is
asked for. On a page with a form and no third party there were five that the
page never named, all of them Google's: `clients2` for the clock, `accounts`,
`www`, `content-autofill` for the form, and `android.clients` for push messages.
`--disable-background-networking` and `--disable-sync` were set, and do not
cover them.

None of it entered a figure, because figures come from the requests of the page.
But every measurement told a company outside the contract that this machine was
measuring something at this moment, and those requests shared the line with the
page.

## Decision

These services are given an address on a port Chromium opens for nobody, and the
clock is asked for on demand only, which nothing does. The switches are among
the launch arguments in section 3 of the methodology, for every measurement and
not only for the free scan.

A test puts the browser behind such a proxy, opens a page with a form and a
password field, waits, and expects to have been asked for that page and for
nothing else.

## Consequences

- The switches are undocumented, and a new Chromium may add a service that none
  of them covers. The test is what notices, and it runs whenever the browser is
  updated.
- No figure changes, and the line is the page's own while it loads.

## Alternatives considered

**Blocking the hosts by name.** The list would be ours to maintain, and a page
that loads something from one of them would be measured without it.
