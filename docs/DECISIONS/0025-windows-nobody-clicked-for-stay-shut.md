# 0025. Windows nobody clicked for stay shut

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: measurement

## Context

The library that drives the browser turns Chromium's popup blocker off, which suits
a test that clicks through an application. A measurement clicks nothing. A page that
opens five windows while it loads had fifteen of them loaded in three runs, with
their pictures, next to the page and over the same connection. The figures of the
page held none of it. On the free scan, a window that opens windows had no limit but
time.

The way the runner counted the nodes of a page added to it. What the library
evaluates in a page passes for a click there, so with the blocker on, the page could
still open a window for each count.

## Decision

The blocker stays on, and the runner reads the page over the protocol, which is no
click. A page gets the windows a visitor gives it who touched nothing: none.

## Consequences

- What is measured is the page and nothing that loads beside it, for
  `balise measure` as for a scan.
- A page that does something else when it is refused a window is measured doing that.
  A visitor's browser shows the same.
- What a service worker loads is still in no figure. METHODOLOGY.md, section 2, says
  so.

## Alternatives considered

**Closing each window as soon as it opens.** Tried: by then its address and the
picture on it had been asked for, in fifteen cases of fifteen.

**Chromium's `--block-new-web-contents`.** Tried: it stops nothing in the pinned
build.

**Counting what the windows load.** They are other pages. The figure would no longer
say how heavy this one is.
