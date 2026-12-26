# 0024. The server keeps registers and writes none

- **Status**: Accepted
- **Date**: 2026-12-26
- **Area**: platform

## Context

A register is a folder on the machine that measured
([0011](0011-the-register-is-a-folder.md)). A build server throws that machine
away after each run, and a colleague cannot open a folder on somebody's laptop.
Both need a place that keeps the register. Several suppliers may share such a
place, and none of them may see the figures of another.

A server that wrote entries of its own would be an author of the evidence. It
would also be a second writer of a chain in which each entry names the one
before it.

## Decision

`balise serve --data` keeps one register for each organisation. An entry comes
from the machine that measured, hashed there, and is added only if it goes on
from the last one the server has. Every hash, link and capture is checked and
every value recomputed before anything is written.

- What is sent is added whole or not at all. When it does not go on from the last
  entry it is refused, with the place where the register ends, and the sender
  writes it again from there.
- The organisation is that of the token. Nothing else in a request says whose
  register it is about.
- A token has a name, an end, and one or both of two scopes. One that adds
  cannot read, so the token of a build job gives no figures away. The server
  stores its hash.
- A browser hands its token in once, for a cookie that no script can see and
  that only reads.
- There are no accounts and no passwords. Tokens are made and withdrawn on the
  machine of the server, with the command line.

## Consequences

- Every command works on a shared register as it does on a folder, with
  `BALISE_SERVER` and `BALISE_TOKEN` set. The folder keeps a copy.
- What the server has is the same folder a laptop has. A backup is a copy of it,
  and `balise verify` checks the copy.
- Nothing can be corrected or deleted through the server. An organisation that
  leaves has its folder removed by hand.
- Whoever runs the server can rewrite a register from beginning to end, as
  anybody can who holds the folder. What shows it is a hash that somebody else
  wrote down earlier.
- A register is read whole for every document. That is fine for thousands of
  entries and will not be for millions.

## Alternatives considered

**Postgres, with a role that may only insert.** It is one more thing to run and
to back up, and its promise ends at whoever administers it. The chain does not
need it. It becomes worth its cost when registers are too large to be read
whole.

**A server that measures for its customers.** It would need the guard of
[0018](0018-a-strangers-address-is-opened-behind-one-door.md) for every page and
a queue for every customer, and it would be the author of the evidence.
