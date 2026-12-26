# Runbook

Operational procedures. Written for the person on the other end of an alert, or
for the same person six months later.

Nobody runs this for others yet. What is here can be done today, on a laptop, a
build machine or one server. Section 10 lists what has no procedure.

Last revised: 2026-12-26.

---

## 1. Local setup

Requirements: Node 22.13 or newer, pnpm, git.

```bash
pnpm install
pnpm dev                  # the web app
pnpm test                 # every suite
pnpm typecheck
pnpm lint
pnpm build
pnpm check:packages       # published package surface
pnpm audit:prod           # what a consumer would install
```

The measurement suites need a pinned Chromium:

```bash
pnpm --filter @balise/runner exec playwright-core install --with-deps chromium
pnpm test:repro           # the reproducibility suite. slow. do not skip it
pnpm balise measure <url> # measure a url and record it (after pnpm build)
```

**Known environment problem.** On some machines Playwright's Chromium extracts
an incomplete bundle. The four capture integration tests and the reproducibility
suite detect this and skip loudly rather than passing vacuously. A skipped
reproducibility suite is not a green reproducibility suite, and CI is the only
place its result counts.

---

## 2. A canon test failed

**Symptom.** A test named for a canon fails, saying the checked-in fixture and
the generator disagree.

**What it means.** An engine's output moved. That is the test working: the
application's numbers are produced by the engines and held to them
([ADR 0003](DECISIONS/0003-generated-canon.md)).

**Procedure.**

1. Do not regenerate first. Read the failure and work out **why** the number
   moved. The diff is the finding.
2. If the move is intended (a threshold changed, a model was corrected), run the
   generator and review the resulting diff line by line:

   ```bash
   pnpm gen:measurement-canon    # run this first; the others sit on it
   pnpm gen:carbon-canon
   pnpm gen:criteria-canon
   pnpm gen:budget-canon
   pnpm gen:attribution-canon
   pnpm gen:ledger-canon
   pnpm gen:findings-canon
   pnpm gen:corpus-canon
   pnpm gen:engagement-canon
   ```

   `capture-canon-source.ts` has no generator of its own: it is the authored
   resource list every other canon reduces, so a change there moves the
   measurement canon and everything under it.

3. Regeneration is deterministic. If a generator produces a different file on
   two consecutive runs with no input change, that is a defect in the generator
   (usually a clock or an unsorted iteration) and it is the thing to fix.
4. If the move is **not** intended, you have found a regression in an engine.
   Fix the engine, not the fixture.

**Never** hand-edit a generated fixture. The file header says so and the test
will catch it, but the reason is worth restating: a hand-edited canon is a
number nothing checks, which is the entire class of defect the canons exist to
remove.

---

## 3. The reproducibility suite is flaky

**Symptom.** `pnpm test:repro` passes sometimes.

**What it means.** The product does not work. The exit test for the whole
measurement contract is that the same commit measured twenty times produces the
same **verdict** twenty times: same pass or fail, same set of significant
changes, same confidence grades. Not the same numbers, which is impossible.

**Procedure.**

1. **Do not loosen the assertion.** Not the tolerance, not the run count, not
   the metric set. This is the one rule in this document with no exceptions.
2. Find the non-determinism. In order of likelihood:
   - the browser build is not pinned, or the container digest changed
   - a browser context is being reused between runs, so a cold pass is not cold
   - an extension, background sync, or Chrome's network prediction is enabled
   - the fixture site is not actually static
   - a timeout is being hit intermittently, so a hung run is being counted as a
     slow one instead of as a failure
3. Compare `EnvironmentFingerprint` across the failing sessions. A fingerprint
   difference explains a verdict difference and is the first thing to rule out.
4. Do not move the suite to a nightly job because it is slow. It runs on every
   merge to main, on purpose.

---

## 4. The noise floor drifted on a scenario

**Symptom.** Measured dispersion on a scenario widened suddenly.

**What it means.** Either the customer's site changed, or our runner environment
did. Both matter, and both are invisible without noticing this.

**Procedure.**

1. Check whether the widening is on one scenario or on many. Many scenarios at
   once points at us; one points at them.
2. If it is us: compare the fingerprints on either side of the change. A browser
   build, an image digest, a throttle profile or a region moved.
3. If it is them: the site became less deterministic. The floor follows by itself,
   and the grades with it. What is left to do is on the site:
   - find what differs between the runs. The captures of one session name every
     file and its size: rotating pictures, advertising, an A/B test
   - have the service serve one version to the measurement, if it can
   - more runs do not help. The spread of a session grows with its runs
4. The floor comes down once fifteen of the last twenty sessions are calm again.
   There is nothing to set, and a register is never edited to get there.

---

## 5. Ledger chain verification failed

**Severity: highest in this document.** Page immediately, at any hour.

**What it means.** An entry's `prev_hash` or `payload_hash` does not reconcile.
Either data was altered, or a bug wrote an entry incorrectly. Both are serious
and only one of them is fixable.

**Procedure.**

1. **Do not repair the chain.** There is no repair utility, deliberately, and
   building one would be the wrong response to this alert. If the chain is
   broken, that fact **is** the finding and it gets surfaced.
2. Run verification and record the full output, including every affected entry.
   `verify` reports all of them, not just the first.
3. Establish which entry is the earliest affected, and what wrote it.
4. Preserve everything. Do not delete, do not re-run the writer, do not
   regenerate a document that referenced an affected entry.
5. A correction is an **appended superseding entry** carrying a `supersedes`
   reference and a mandatory reason. The original stays visible forever.
6. If a customer-visible document referenced an affected entry, tell the
   customer. A compliance product that quietly fixes its own evidence has no
   product.

**What stands behind the chain is not a lock.** An entry that was changed fits
neither its own hash nor the entry after it, and `balise verify` names it. A
server recomputes every entry, capture and figure it is sent before it writes
anything, and adds only what goes on from its last entry. And others hold
copies: each document carries the chain up to the day it was made, and a folder
that pushed to a server still has its own.

**What this does not stop.** Whoever can write in the folder can rewrite the
whole chain, hashes included, and `balise verify` finds nothing wrong with the
result. Only something kept elsewhere shows it: an older document
(`balise verify new.pdf --after old.pdf`), a hash somebody noted
(`balise verify new.pdf --expect <hash>`), or the folder that pushed, where every
command says that the two registers are not the same.

---

## 6. Releasing the published packages

Five packages go to npm: `@balise/schemas`, `@balise/measure-core`,
`@balise/carbon-models`, `@balise/criteria-engine`, `@balise/rule-packs`.

**Publishing is manual**, by `workflow_dispatch` on the `release` workflow,
defaulting to a dry run. An automated publish on every green main would put the
measurement kernel on npm before a person decided it was ready, and once someone
has installed a version, unpublishing is not a fix.

**Before dispatching:**

1. `pnpm check:packages` passes. It checks licences, READMEs, changelogs, the
   dependency allowlist, and that no published source calls `fetch`, reads
   `process.env`, or reaches for `Date.now` or `Math.random`.
2. The changelog for each package being released is true, including the
   migration note if anything is breaking.
3. Version bumps follow semver **per package**, independently.
4. A breaking change to `classifyDelta`, the noise floor, or a pack format
   carries an ADR ([docs/DECISIONS](DECISIONS/)).

**The workflow** runs lint, typecheck, tests, build, the surface check and the
production audit, then packs all five, installs the tarballs into an empty
directory and runs them there. That last step is the only one that exercises the
resolution path a consumer takes; inside the workspace everything resolves
through a symlink to a sibling's `src`.

Run the dry run first. Read its output. Then dispatch with `dry_run: false`.

---

## 7. A dependency advisory landed

**Blocking:** a high-severity advisory in the production tree. That is what a
consumer of the published packages installs.

**Non-blocking but fix it:** anything in the dev tree.

```bash
pnpm audit:prod                    # the blocking gate
pnpm audit --audit-level moderate  # the full picture
```

If the advisory is in a runtime dependency of a published package, it is on a
two-item allowlist (`zod`, and the packages themselves) and the decision is
whether to upgrade or to remove the dependency. Removing is usually available,
because the surface is small on purpose.

---

## 8. Regenerating a document after an engine change

Anything that changes what a **historical** report would say if regenerated is a
decision nobody takes alone (operating manual section 29).

Before regenerating a document that a customer has already received:

1. Establish what would change and by how much.
2. If any figure moves, the old document is still valid evidence under the
   methodology and pack versions in its own footer. Its hash is in the ledger.
3. A new document is a new ledger entry, not a replacement. Both exist.
4. Tell the customer which one their buyer is holding.

---

## 9. Keeping registers for others

`balise serve` in a folder shows that folder to this machine. With `--data` it
keeps the registers of several organisations, and shows each one its own:

```bash
balise token create --data /srv/balise --org metropole --name "build" --scope ingest
balise token create --data /srv/balise --org metropole --name "c. morel" --scope read
balise serve --data /srv/balise --public-url https://balise.example.fr --proxy 127.0.0.1
```

`--org` is the name the register already has, which `balise verify` prints.

- **It speaks http, on this machine.** A web server in front of it answers https
  under the public address, passes on the `Host` header, lets bodies of 32 MB
  through, and ends `X-Forwarded-For` with the address the visitor came from.
  `--proxy` is the address that web server asks from, and the only one whose
  header is believed. Without it all visitors count as one and share one set of
  limits.
- **Everything it keeps is in the folder.** `tokens.json` holds the hashes of the
  tokens, `registers/<organisation>/` what `balise` keeps in any folder. To back
  up, copy it. To see that a copy is good:
  `balise verify --dir registers/metropole`.
- **A token got out.** `balise token list --data /srv/balise` gives its number,
  `balise token revoke <number> --data /srv/balise` ends it and every page that
  was opened with it, without a restart. What was sent with it stays: look at the
  register from the day it got out.
- **The disk can fill up.** There is a limit to what is taken at once, and none to
  what an organisation adds over the months.
- **The log** goes to the terminal, one line for each request: method, path,
  status, duration. No query, no token, no address of a visitor.

### With the free scan

`--scan 200` lets anybody who reaches the server have a page opened in a browser on
it, 200 times a day at most. Without the option there is no scan.
[ADR 0018](DECISIONS/0018-a-strangers-address-is-opened-behind-one-door.md) says
where that browser may go, and
[ADR 0026](DECISIONS/0026-the-free-scan-keeps-nothing-and-shares-nothing.md) what a
scan may cost and what is kept of it. What the server cannot see to itself has to be
around it:

- **A machine of its own, away from the registers.** A virtual machine, say, and a
  `--data` folder that stays empty. Sandboxes of browsers have had holes, and behind
  this one should be nothing worth taking.
- **A ceiling for the memory.** Beside the server, a scan of a page of 450 KB
  took 310 MB, and one of 8 MB with 18,000 elements 460 MB (private memory of all it
  starts, on Windows 11). Fifty reports of the largest size add 100 MB.
  A page that wants to takes all there is, for as long as its scan may last, and the
  server has no means to stop it. systemd does:

  ```ini
  [Service]
  User=balise-scan
  # as this user, once before: balise browser
  ExecStart=/usr/local/bin/balise serve --data /srv/balise-scan --public-url https://scan.example.fr --proxy 127.0.0.1 --scan 200
  MemoryMax=2G
  MemorySwapMax=0
  TasksMax=600
  OOMPolicy=continue
  ```

  With `OOMPolicy=continue` the service goes on when the kernel ends one of its
  processes, and that scan has failed. For a container it is `--memory 2g
  --memory-swap 2g --pids-limit 600`. **Neither has been tried yet.** Do that before
  strangers can reach it, with a page that fills an array without end.
- **User namespaces**, which chromium builds its sandbox from. Without them `--scan`
  does not start, and says so. Ubuntu 24.04 gives them to every program after
  `sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, as the workflow of this
  repository does it. In containers they are usually forbidden, which is one more
  reason for a virtual machine.
- **A name server that knows no internal names.** The time a refusal takes would tell
  which of them exist.
- **A firewall** that lets the machine out to its name server and to ports 80 and 443
  of the public internet, and to nothing of the network it stands in.
- **The log of the web server in front.** Ours has eight characters of the number of a
  scan and no visitor. That one writes the address of the visitor next to the whole
  number, which opens the report as long as there is one: leave `/api/scans` out of it.

---

## 10. What has no procedure yet

- Rotating the digest of the pinned container. There is no such container, which
  is why every session made so far is marked as not being audit evidence.
- An alert when a chain does not hold (section 5) or a floor drifts (section 4).
  `balise verify` ends with 1, so a job that runs it every night is a start.
- Deleting old captures. How long they are kept is not decided.
- A site that asks not to be scanned. There is no list of such sites.
