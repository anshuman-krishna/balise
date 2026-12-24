# 0012. No body is read back

- **Status**: Accepted
- **Date**: 2026-12-24
- **Area**: measurement

## Context

After a page had loaded, the runner read every body back from the browser to
learn its decoded size. Where the browser had kept none, the library underneath
downloaded the address again without saying so. The audited site saw a second
request for each picture it serves broken and each file the page prefetches, a
server that never finishes a broken picture held the run until its timeout, and
nothing limited the size of what came back. On an address a stranger typed, that
is a way to make this machine download anything.

The same reading showed two answers told wrong. A picture the browser cannot
decode ends where it gave up and is reported as finished, without its headers. A
`204` or a `HEAD` is reported as aborted although nothing of it is missing.

## Decision

- Sizes come from the browser's network events: what arrived, and what it became
  once decoded. No body is asked for, so nothing is downloaded twice.
- An answer that ended before its last byte is marked `cutShort`: less arrived
  than it declared, or it declared nothing and stopped part way. An answer that
  has no body by definition is whole, whatever it declares.
- Inside a frame from another site the events are not ours to hear. The bytes
  come from the library there, and the decoded size is recorded as unavailable.

## Consequences

- An answer weighs what the server put on its socket, to the byte. A test holds
  the capture to the socket's own count. One kind is five bytes short: an empty
  answer in chunked encoding that no script reads, which the browser lets go
  before the end of the chunks.
- An answer cancelled before its first byte, with no length declared, is not
  marked. The browser reports an empty one in the same words.
- A decoded size no longer depends on the page's charset, nor stops at 8 MB.
- Decoded sizes inside third-party frames are gone from the inventory.
- A picture given up on inside a third-party frame is not marked.
- `transferred_bytes` is unchanged except on a page with a broken picture, which
  gains that picture's headers.

## Alternatives considered

**Taking the browser offline before reading back.** The second download ignores
that setting.

**Marking an answer as cut short whenever the browser says it failed.** Every
analytics beacon answered with a `204` would be reported as damage.
