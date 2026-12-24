# 0011. The register is a folder

- **Status**: Accepted
- **Date**: 2026-12-24
- **Area**: ledger

## Context

The chain had one store, in memory. Appending read the head and then inserted, so
two processes finishing together would both link to the same entry and fork it.
A database was planned for the job, and a supplier's laptop does not have one.

## Decision

- One organisation's register is a folder. `register.ndjson` holds one entry per
  line and is only ever appended to. `captures/` holds each capture under the
  sha-256 of its canonical content.
- The store takes the head and gives back the next entry as one step, under a lock
  file. A lock whose owner died is reported and never taken over.
- A line cut short by a crash stops every later append until someone deletes it.
  Nothing was told that entry existed.
- Hashing comes from `@noble/hashes` instead of `node:crypto`, so the verifier in
  a browser is the verifier on the command line. A test holds it to node's.
- The canonical form refuses anything but plain objects. A `Date` in a payload used
  to be hashed as `{}`.

## Consequences

- The register can be read with a text editor, copied, and kept in a backup.
- Whoever owns the folder can rewrite all of it, and the result verifies. A chain
  proves order and integrity to someone who holds an earlier hash, and nothing to
  someone who does not. The documents print the hash for that reason.
- Every read parses the whole file. That is a few milliseconds for the thousands
  of entries one organisation produces.

## Alternatives considered

**SQLite.** A native dependency or an experimental module, for a file that is
written a few times a day and never updated.

**Taking over a stale lock.** Two processes that both decide the lock is stale can
both end up holding it. A message naming the file costs one deletion after a
crash.
