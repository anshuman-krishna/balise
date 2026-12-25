# 0016. The service is where the page ends up

- **Status**: Accepted
- **Date**: 2026-12-25
- **Area**: measurement

## Context

Third party is whatever comes from another origin than the service. The service
origin was read off the address that was asked for. Most addresses people type
move: `http://` to `https://`, `exemple.fr` to `www.exemple.fr`. Every file of
such a page came from "another origin", and its third-party share read close to
100%.

## Decision

The service origin is the origin of the page once it has come to rest, after
every redirect it followed. It is recorded in the capture, as before.

The redirects themselves are answers from the origin that was left. They count
as third party, like anything else that is not the page's origin.

## Consequences

- An address that moves gives the figures of the page it moves to, plus a few
  hundred bytes of redirect. Naming the final address in `balise.yml` spares
  them, and `balise measure` says so.
- A page that sends its visitor to a login on another origin is measured as that
  login. The document in the inventory shows it.
- Sessions recorded before this keep the origin they were recorded with. A page
  whose address moved shows its third-party figures drop once.
- `transferred_bytes`, `request_count`, `dom_node_count` and `js_execution_ms`
  do not change.

## Alternatives considered

**Treating the registered domain as the service.** `exemple.fr` and
`cdn.exemple.fr` would count as one, and so would two services that share a
domain. It takes a list of public suffixes, whose updates would move figures
that nobody changed.

**Refusing an address that moves.** Correct, and the first thing a newcomer
types is refused.
