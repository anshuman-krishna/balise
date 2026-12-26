# Balise measurement methodology

**Version 1.0-draft.3. A draft: nobody outside has reviewed it yet.**

This document is the public measurement contract. It states exactly how a figure
produced by Balise was arrived at, so that a buyer can check the claim without
trusting the supplier who makes it, and so that two measurements taken months
apart can be compared at all.

It is versioned. Every stored measurement records the methodology version it was
taken under, and a historical report regenerated later says what it said at the
time. Changing anything in this document is a breaking change: it requires a new
version, an ADR, and a migration note explaining how existing data relates to the
new method. Section 13 lists the versions.

What is written here is what the tool does today. Section 12 says why the numbers
are what they are, and what is still open. While this is a draft, no measurement
taken by Balise should be presented as evidence under "methodology 1.0".

---

## 1. What is measured

A **service** is a digital service under audit. A **scenario** is one page or one
scripted journey within it. A **run** is one loading of one scenario under one
throttle profile and one cache pass.

Six metrics are extracted from every run:

| Metric | Unit | Definition |
| --- | --- | --- |
| `transferred_bytes` | bytes | Sum, over every response, of the encoded response body plus its response headers. What crossed the wire, not what the page decompressed to. |
| `request_count` | count | Every request the page sent, including redirects and requests that returned no body. |
| `dom_node_count` | count | `document.getElementsByTagName("*").length` at network idle. |
| `js_execution_ms` | ms | Chrome DevTools Protocol `Performance.getMetrics` → `ScriptDuration`, converted from seconds. Wall-clock time of the measured load only. |
| `third_party_bytes` | bytes | Transferred bytes from any origin other than the service origin. |
| `third_party_share_pct` | pct | `third_party_bytes / transferred_bytes`, as a percentage. Zero when nothing was transferred. |

The DOM node count is also captured at the `load` event and retained on the raw
capture, but `dom_node_count` is the network-idle figure: it is the stricter of
the two, and it is the one that reflects what the page settles at.

**Third party** means a different origin than the service's, decided by exact
origin comparison and nothing else. The service origin is the one the page is on
when it is measured: an address that redirects to another origin is measured
there, and only its redirect counts as third party.

**What a page makes out of what it already has is not counted.** An image written
into the document (`data:`) or a script put together in the browser (`blob:`) never
crosses the wire. It is no request, it weighs nothing, and it is not in the
inventory. The file it was made from is.

Every metric in this table falls into the same direction of harm: it regresses
when it grows.

### 1.1 The resource inventory

The six metrics are a reduction of the run's capture, and the capture is kept.
For every response the page received, the capture records:

| Field | What it is |
| --- | --- |
| URL | The address requested, without its query string, its fragment or any credentials. A trailing `?` says a query was there. |
| Resource type | What the browser did with the response: document, script, stylesheet, image, font, media, or other. Anything the browser reports outside those six is `other`; no category is inferred from a file extension. |
| Transferred bytes | Encoded body plus response headers, as they arrived. For a redirect, or an answer cut short, that is what was received and not the length it declared. The quantity `transferred_bytes` sums. |
| Cut short | Set on an answer that ended before its last byte, because the page cancelled it, the browser gave up on it, or the connection broke. The command line tool names these, because a page full of them looks lighter than it is. Not set where no length was declared and nothing of the body had arrived: an empty answer looks the same. |
| Decoded bytes | The body after content-encoding is undone, as the browser counted it. Recorded as unavailable, never substituted from the transferred size, for a redirect, for an answer cut short, and inside a frame from another site. |
| Unused decoded bytes | Decoded bytes never executed, from the coverage capture. Applies to scripts and stylesheets only; anything else records it as not applicable rather than as zero. |
| Start and duration | When the request started, measured from the start of the navigation, and how long it took to the last byte. Recorded as unavailable where the browser reports no timing. |

An icon the page declares counts like any other file, unless its address ends in
`/favicon.ico`. The library driving the browser keeps those requests to itself,
and Chromium asks for that address on its own, once per browser rather than once
per page, so counting it would set the first run apart from the others. A page
whose icon has that name is heavier than its figures by the size of the icon.

Where an answer was cut short and the browser does not say how much of it
arrived, which happens inside a frame from another site, it is listed as unsized
and counted in no figure. The byte figures of that run are then a floor, and
every surface that shows them says so.

Two consequences worth stating, because both are places a report could quietly
overstate itself:

**Unused decoded bytes are not a saving.** They are a share of what the page
decompressed, not of what it transferred. What compression would have done with
those bytes is a different question, and the figure is never presented as bytes
that could be removed from the wire.

**Coverage is measured, not estimated.** V8 reports nested execution ranges, and
a character counts as executed only when the innermost range containing it ran;
a function that ran while one of its branches did not is credited for the branch
by any method that simply sums the ranges with a count. Offsets are positions in
the source text rather than byte offsets, so the unused share is measured over
the text those offsets cut. A coverage report that does not describe the text it
arrived with yields no figure at all rather than an approximate one.

### 1.2 Findings

A finding is a quantity read off the capture, stated with what it is a share of.
It is never a projected saving. "Convert these images and save 214 KB" is a
statement about a page nobody measured, and a report that mixes one measurement
with one projection has to be read as a projection throughout.

The published library `measure-core` derives findings from a capture. No command and
no document shows any of them, because the thresholds they go by are open (section
12.1).

Seven are defined. Six are quantities the capture holds:

| Finding | The quantity | Its share is of |
| --- | --- | --- |
| Image weight | Transferred bytes of every image response | The page's transferred bytes |
| Font weight | Transferred bytes of every font response | The page's transferred bytes |
| Third-party weight | Transferred bytes from origins other than the service's, counted by distinct origin | The page's transferred bytes |
| Heaviest response | Transferred bytes of the single largest response | The page's transferred bytes |
| Unexecuted script bytes | Decoded script bytes coverage found unexecuted | The decoded bytes of the scripts coverage measured |
| Unapplied stylesheet bytes | Decoded stylesheet bytes coverage found unapplied | The decoded bytes of the stylesheets coverage measured |

The seventh is a position rather than a weight. EcoIndex publishes quantile
tables for DOM node count, request count and page weight, and a measured value
can be placed in that published distribution: "past the 90th percentile of the
pages EcoIndex's reference distribution covers". This is the only comparison
Balise makes between one service and others, it is made against a table anyone
can read, and the source and its version are printed with the number. Balise
maintains no corpus of its own and states no position against one.

Three rules govern how findings degrade:

**A finding coverage could not see is withheld, not zeroed.** Coverage is off by
default on a measured run (section 12), so on most runs the unexecuted-byte
findings are reported as not measured, with the number of files they would have
covered. Reporting zero unused bytes would be a claim; withholding is what
happened.

**Partial data is counted, not dropped.** Where coverage was captured for some
files of a type and not others, the finding is raised over the files it measured
and states how many it could not see, so the quantity reads as a floor rather
than as the whole.

**Nothing is raised below a minimum weight.** On a 40 KB page the fonts are most
of the page and saying so is arithmetic. The minimum is 50 KB.

The thresholds that decide whether a share is raised at all, and whether it is
raised as a caution or as a breach, are provisional: see section 12.1.

### 1.3 What earlier records got wrong

Until 24 December 2026 the runner had four faults. Captures taken before that
date carry them, and they cannot be corrected after the fact:

- **`js_execution_ms` was 0 in every run.** The figure was read on a protocol
  session that had never asked for it, and the missing answer was written down as
  zero. Any verdict, budget or confidence grade on it meant nothing.
- **A download the page cancelled counted at its declared length.** A video
  stopped after 64 KB could weigh 5 MB in `transferred_bytes` and in the third
  party figures. A redirect counted the body it declared as well.
- **A response whose size could not be read counted as 0 bytes**, with nothing to
  say so.
- **Query strings were recorded.** Session ids and signed tokens in resource
  addresses stayed in the capture.

The warm pass would also have counted the scripts of the load that fills the
cache, had the script time been read at all.

Two smaller faults were found the same day. A picture the browser could not
decode counted without its response headers, a few hundred bytes. And after each
measured load the runner asked the site again for what the browser had not kept,
broken pictures and prefetched files, which entered no figure and did appear in
the site's own logs.

Until 26 December 2026 a file the page had put together itself (`blob:`) counted
as a request and was listed with the others.

## 2. What is not measured

Balise measures a web service loaded in a browser. It does not measure server
infrastructure, employee devices, mobile applications, or organisation-wide IT
footprint. It does not run on real hardware: measurements are taken in a
headless browser in a container, which is a deliberate trade of absolute
accuracy for reproducibility. A competitor measuring on real devices will report
different numbers, and for some questions theirs are better ones. Ours are
repeatable, and repeatability is what a contractual claim needs.

What a page sets going beside itself is not in its figures. A window it opens stays
shut, as it does for a visitor who clicked nothing. What a service worker fetches is
loaded and not counted. And a page that uses a shared worker cannot be measured:
the browser never tells the end of its loading, and the run fails and names it.

## 3. The browser

Measurements are taken with Chromium, pinned to an exact build:

- Playwright `1.56.1`, Chromium revision `1194`.
- The **full Chromium build**, not Playwright's headless shell. The shell omits
  parts of the rendering and networking stack, and we are measuring what a
  visitor's browser does.
- The container image digest is recorded on every run. A run taken outside the
  pinned container records `unpinned-local` in place of a digest and is marked
  as not audit evidence, at every surface where it appears.

The browser is launched with Chrome's own adaptive behaviour disabled, because
those features change what a page does between two identical runs. The services
Chromium asks for whatever page is open (accounts, push messages, form filling,
the clock) are given an address it never opens, and the one name it fetches its
spelling dictionary from leads nowhere, so that a measurement asks for the page
and for nothing else:

```
--disable-extensions
--disable-background-networking
--disable-background-timer-throttling
--disable-client-side-phishing-detection
--disable-component-update
--disable-default-apps
--disable-sync
--no-first-run
--no-default-browser-check
--metrics-recording-only
--gaia-url=http://127.0.0.1:9
--google-base-url=http://127.0.0.1:9
--gcm-checkin-url=http://127.0.0.1:9
--autofill-server-url=http://127.0.0.1:9
--host-resolver-rules=MAP redirector.gvt1.com ~NOTFOUND
--enable-features=CDPScreenshotNewSurface,NetworkTimeServiceQuerying:FetchBehavior/on-demand-only
```

One switch the library that drives Chromium would add is left out:
`--disable-popup-blocking`. Nobody clicks during a measurement, so no window opens.

Chromium runs inside its own sandbox. Turning that off takes an explicit
`BALISE_CHROMIUM_SANDBOX=off`, for throwaway build machines that cannot provide
one.

Every run gets a fresh browser context. Nothing is reused between runs: a reused
profile carries cache, storage and connection state from the previous run, and a
cold pass would stop being cold.

## 4. Throttle profiles

Three named profiles. A profile fixes the network, the CPU, the viewport, the
device scale factor, the locale, the timezone and the user agent, because a run
is only comparable to another run taken under an identical description of a
machine.

| | `desktop-fibre` | `mobile-4g` | `mobile-3g` |
| --- | --- | --- | --- |
| Download | unthrottled | 1.6 Mbps | 400 Kbps |
| Upload | unthrottled | 750 Kbps | 400 Kbps |
| Added latency | none | 150 ms | 400 ms |
| CPU throttling | 1x | 4x | 4x |
| Viewport | 1440 x 900 | 390 x 844 | 390 x 844 |
| Device scale factor | 1 | 3 | 3 |
| Locale | fr-FR | fr-FR | fr-FR |
| Timezone | Europe/Paris | Europe/Paris | Europe/Paris |

Throttling is applied through the Chrome DevTools Protocol
(`Network.emulateNetworkConditions` and `Emulation.setCPUThrottlingRate`), not
at the operating system level.

The user agent is fixed by the profile and does not vary with the host the
runner happens to be running on: a run from a developer's laptop and a run from
the container must ask the server the same question. Only the Chromium major
version varies, so a patch upgrade does not change the user agent, while the
recorded browser build does.

Balise identifies itself in the user agent, on every request it makes:

```
Balise/0.1 (+https://balise.fr/robot)
```

## 5. Runs and passes

- **Five runs per scenario** by default. Configurable upward, never below three.
  A single run is not a measurement.
- **Cold and warm passes are measured separately and never averaged together.**
  They answer different questions. The cold pass is a fresh context. The warm
  pass loads the page once to fill the cache of that context, closes it, and
  measures a second tab, so nothing of the first load is counted.
- A run has a hard timeout. A hung run is a failed run, not a slow one.
- **A failed run is a failed run.** It is recorded and visible. It is never
  imputed, interpolated, or quietly dropped from the denominator.
- Below three successful runs there is no aggregate. The result is reported as
  insufficient runs, and no budget or verdict may rest on it.

## 6. Aggregation

Across the runs of one scenario and one pass, Balise reports the **median** and
the **median absolute deviation**.

Never the mean, and never the standard deviation. Page load distributions have
long right tails; a mean is dominated by outliers and is not reproducible, and a
standard deviation inherits the same problem. The median absolute deviation is
the median of the absolute deviations from the median.

Values are stored raw. Rounding, thousands separators and decimal precision are
formatting applied at the point of display, never to the stored figure.

## 7. The noise floor

The noise floor is how far a figure moves while nobody touches the page. A
difference that stays within it is not a change. It is computed **per metric, per
scenario**, from that scenario's own sessions:

```
spread of a session = its heaviest run - its lightest run
noise floor         = the spread that three of the last sessions in four stayed within
the last sessions   = the last 20 in the same environment, and 10 at least
```

It is not a percentage, and there is nothing in it to set.

The spread is used here and not the deviation of section 6, because a median
absolute deviation does not see what fewer than half of the runs do. A page that
shows one of three pictures, or a video to one visitor in four, has sessions whose
runs nearly all agree, and the median still moves from one to the next by the size
of the picture. Section 11.2 has what that does to a rule built on deviations.

**With fewer than 10 sessions there is no floor.** Everything on that scenario is
low confidence, no delta receives a verdict, and no budget can fail on it. Budgets
activate once the floor is established. This is the honest degradation: without a
floor there is nothing to say.

**A floor can be zero.** A page that is served the same every time has nothing that
could hide a change, so one byte is a change on it.

**What moves between sessions is not in it.** A machine that is slower today makes
every run of a session slower, and their spread does not show it. A floor made of
the differences between sessions would, and it would count every real change as
noise until the sessions before it have left the window. A metric that moves
between sessions while nobody touches the page fails the test of section 11, and
gets no verdict at all.

## 8. What counts as a change

A delta between two aggregates is classified once, by one function, called from
everywhere. There is no second implementation in the API or the interface.

1. If the noise floor is not established, the classification is
   **indeterminate**. No floor, no verdict.
2. If the absolute delta is **less than or equal to** the floor, the
   classification is **no significant change**. Equality is not significance.
3. Otherwise the delta is a **regression** if it moved in the direction of harm,
   and an **improvement** if it moved the other way.

A delta below the floor is reported as no significant change even when its sign
looks favourable, and even when a nicer chart would result from saying
otherwise.

Two sessions with different environment fingerprints are not compared.

## 9. Confidence

Every figure but script time (section 11.1) carries a grade. It says how far from
the figure another session could lie. That is taken from the wider of two spreads,
the session's own and the noise floor, as a share of the median:

| Grade | Condition |
| --- | --- |
| **High** | up to 5%, from at least 5 runs |
| **Medium** | up to 15% |
| **Low** | beyond 15%, or no established noise floor, or fewer than 3 runs, or fingerprints that differ between runs |

A median of zero is graded high only while nothing moves: any spread around zero is
infinitely wide.

Without a floor nothing is known about another session. Five tight runs on a page
with one week of history repeat well, and nobody can say what the page does next
week. Calling that high confidence would say we know something we do not.

Low confidence is shown wherever the figure is shown. It is never omitted to
save space.

## 10. Carbon estimation

Every configured model runs on every measurement. Models are versioned, and a
historical estimate stays bound to the model version it was made under.

| Model | Spec version | Source |
| --- | --- | --- |
| EcoIndex | 1.0 | Published CNUMR method: quantile tables and formula |
| Sustainable Web Design | 4.0 | Published segment constants |
| 1byte | 2021 | Constants as carried by the Green Web Foundation's co2.js |

Rules:

- **There is no headline number.** The primary display is a band across the
  models, with the customer's chosen reference model marked. Models disagree,
  that disagreement is information, and it is never averaged away, reconciled,
  or trimmed of outliers.
- **A gCO2e band carries only models that respond to grid intensity and to
  hosting.** See section 10.1. Every model still runs, and every model's output
  is still shown; what this rule governs is which outputs share one axis.
- Each model declares its assumptions **as data**. Those assumptions are
  rendered wherever that model's output appears. An assumption that is not in that
  list is an assumption we are hiding.
- Grid intensity materially changes results, and France's grid is unusually low
  carbon. A supplier who knows where the visitors are names the grid in
  `dossier.yml`, with its source. Otherwise 56 gCO2e/kWh is used, for France, and
  the estimate says that this is the default. Section 12 has where it comes from.
- Green hosting is credited only where the supplier declares it with a source and
  the date it was checked on. A hosting claim without a date is worthless eight
  months later in an audit.
- Where a model includes embodied emissions, that is stated. Where it does not,
  that is stated too.

### 10.1 Which models share a band

Two models can be drawn on one axis when they estimate the same quantity. Not
all of ours do.

SWD v4 and 1byte are energy models: they multiply data volume by an energy
intensity and an emissions intensity. EcoIndex is not. Its published method
scores a page from three measurements (DOM nodes, requests, page weight), and
the gCO2e figure it carries is read off that score with the formula
`2 + 2 x (50 - score) / 100`. Feed EcoIndex a page served from a French data
centre on renewable electricity and the same page served from a coal grid, and
it returns the same number, because nothing about electricity is an input.

That is not a defect in EcoIndex. It answers a different question: how heavy is
this page, on a scale calibrated against the French web. It is a useful question
and the referential's own audiences read the grade fluently. But a rating
converted to grams is not the same quantity as grams computed from energy, and
putting the two on one axis states a comparison that is not true.

So, in force from this version:

- The gCO2e band carries the **energy models**: SWD v4 and 1byte.
- **EcoIndex is reported as its published output**, a score out of 100 and a
  grade from A to G, shown beside the band and never inside it. Its gCO2e figure
  remains available in the model detail, labelled as derived from the score.
- A model declares its method **as data**, in the same way it declares its
  assumptions, and the rule above is applied from that declaration rather than
  from a list of model names here. Adding an energy model widens the band.
  Adding a score-derived one does not, and it is reported on its own terms.

#### What the band does and does not respond to

Being an energy model is not the same as tracking the visitor's grid, and the
distinction has to be stated rather than implied.

| Model | Method | Applies the visitor grid | Responds to green hosting |
| --- | --- | --- | --- |
| SWD v4 | energy | yes | yes |
| 1byte | energy | no, fixed 519 and 475 gCO2e/kWh | yes |
| EcoIndex | score-derived | no | no |

1byte is in the band and does not use the measured grid intensity: its published
constants are a US data centre mix and a 2018 global network average, and the
reference implementation applies them unconditionally. That is carried in the
model's own assumptions and rendered wherever its output appears. It is a caveat
on one edge of the band, not a reason to draw it somewhere else, because it is
still grams computed from energy.

The practical consequence on a French service is worth naming: only one model in
the band knows the grid is French, so on a low-carbon grid the band is wide and
its upper edge is a model using a global average. That width is the honest
answer, and it is the reason a report states the grid it assumed on its face.

Each model's declared method and sensitivity are held to its actual behaviour by
tests: a model that claims to respond to grid intensity, and does not, fails.
This section's rule was written on the assumption that both energy models
tracked the grid, and that test is what corrected it.

### 10.2 Comparing one service with another

Two comparisons are defined, and they are not the same kind of claim. No command and
no document makes either of them.

**Against a published distribution.** A measured value is placed in the quantile
tables EcoIndex publishes for DOM nodes, requests and page weight. The table is
someone else's, it is public, and the source and its version travel with the
number. This is what the seventh finding does (section 1.2).

**Against a corpus.** Balise keeps none. A ranking of services that were measured
with it is held to these rules:

1. **The corpus is what was measured.** The ranking states the number of services
   it holds. It does not state a number of services someone intends to measure.
2. **A rank is on a measured quantity**, transferred page weight, not on an
   estimate. Adjacent services' gCO2e bands overlap, so ordering by them would
   assert a precision the bands themselves deny.
3. **A position is stated as a position**, "6th of 12", never as a percentile.
   A percentile over twelve services is a rank wearing a statistic's clothes.
4. **Every row in a comparison is measured identically**: one page per service,
   one cache pass, one throttle profile, the same run count. A shared axis
   across rows measured differently is invariant 3 with the fingerprint dropped
   out of the argument.
5. **Hosting is per service.** Green hosting credit is applied only where the
   Green Web Foundation check was made, and the date is carried. An unchecked
   host receives no credit, and the ranking says how many were unchecked.
6. **A trend is two measurements against the scenario's own floor**, classified
   by the same function as every other delta. Where no floor is established
   there is no trend, and the cell says so.

### 10.3 Contractual engagements

An engagement is a measured figure, a threshold someone signed, and the margin
between them. Only two of those are authored: the wording it carries into the
annexe, and the threshold.

1. **Margin has one definition.** `(threshold - measured) / threshold`. The
   denominator is the signed threshold, never the measured value. Over the
   measured value the same pair reads 11.3% where this reads 10.1%, which is how
   two surfaces came to print different headroom for one contract.
2. **An engagement nobody signed has no contractual state.** It is shown as the
   proposal it is, it still says plainly whether it is met today, and no surface
   reports it as held or not held. Reporting a breach of an obligation the
   contract does not contain is worse for the supplier than reporting nothing.
3. **A gauge and the figure beside it are one computation.**
4. **An estimate carries its band and its reference model** here as everywhere
   else, including in a commitments table where the column is narrow.
5. **A trend is drawn only from history the scenario kept**, classified by
   `classifyDelta` against that scenario's floor. No history, no line, and the
   cell says so.
6. **No figure after a remediation is stated.** A report may say what is planned
   and when; what the measurement will be afterwards is the next measurement's
   answer, not this one's.

## 11. Reproducibility

The exit test for this methodology is verdict stability, not numeric equality.
Identical numbers from a real browser are impossible; identical verdicts are the
thing a contract depends on.

An unchanged service measured repeatedly must produce, every time:

- the same delta classifications,
- the same confidence grades,
- the same budget pass or fail.

This is tested against a fixture site on every merge, and the test is slow on
purpose. If it becomes flaky, the fix is to find the source of non-determinism.
It is never to loosen the assertion.

Nothing is asserted about a metric that section 11.1 says does not reproduce, as
Balise gives no verdict on it either. Each run on GitHub shows the figures of all
six on its page.

### 11.1 What the test says

Run twice on 24 December 2026, on a shared Windows 11 laptop outside the pinned
container, with Chromium 141.0.7390.37: 21 sessions of 5 cold runs on
`desktop-fibre`, one unchanged page, each later session compared with the first.
The laptop was shared with other work both times, and how much was not recorded.

| Metric | Session medians | Noise floor | Verdicts on 20 comparisons |
| --- | --- | --- | --- |
| `transferred_bytes` | 3,153 every time | 0 | no change, 20 |
| `request_count` | 3 every time | 0 | no change, 20 |
| `dom_node_count` | 1,509 every time | 0 | no change, 20 |
| `third_party_bytes` | 2,247 every time | 0 | no change, 20 |
| `third_party_share_pct` | 71.27 every time | 0 | no change, 20 |
| `js_execution_ms`, first time | 17.75 to 38.92 | 1.09 | no change 13, regression 5, improvement 2 |
| `js_execution_ms`, second time | 19.16 to 36.85 | 2.96 | no change 3, regression 16, improvement 1 |

**Script time does not pass.** Nothing changed, and seven comparisons in twenty
said it had, then seventeen. The five other metrics gave the same figures both
times, on a page that serves the same bytes to every request.

The verdicts in this table come from the rule of version 1.0-draft (section 13).
What the test says under the one of section 7 is not in it yet.

Until script time reproduces, `js_execution_ms` is reported with the spread of its
runs and nothing else: it gets no confidence grade and no verdict, and a limit or an
engagement on it is shown as not settled, neither held nor exceeded. It reproduces
when fewer than one comparison in a hundred was called a change, over fifteen runs of
the test on GitHub's machine and fifteen on a laptop somebody is working on
([ADR 0023](DECISIONS/0023-what-reproduces-is-read-from-many-runs.md)).

### 11.2 What the rule costs

`pnpm study:floor` runs the rule of section 7 on pages nobody changed, with
invented noise, next to rules that were in use or were considered. Runs are
independent there and nothing moves between two sessions. The rates depend on how
a page moves and not on how far, because every rule here grows with the noise.
Each is over 5,000 comparisons, for a page with ten sessions behind it, the least
that gives it a floor.

How often two sessions of an unchanged page are called a change:

| What the page does | 1.2 x MAD, 5 runs | 5 x MAD, 5 runs | **in use, 3 runs** | **in use, 5 runs** | **in use, 9 runs** |
| --- | --- | --- | --- | --- | --- |
| normal noise | 43.3% | 0.7% | 3.0% | 0.1% | 0.0% |
| one run in seven is slowed | 42.0% | 1.6% | 3.5% | 0.3% | 0.0% |
| one picture of three | 52.7% | 41.2% | 1.6% | 0.0% | 0.0% |
| more for one visit in four | 18.4% | 18.4% | 0.5% | 0.0% | 0.0% |
| more for one visit in seven | 4.6% | 4.6% | 2.9% | 0.2% | 0.0% |

**With five runs, fewer than one unchanged comparison in a hundred is called a
change. With three, fewer than one in twenty.** With twenty sessions behind the
page the highest rates are 0.2% with five runs and 4.2% with three. A test holds
the rule to the two limits.

The price is what goes unseen. Where the noise is 3% of the page, this is the
growth that is called a regression 8 times in 10, with five runs:

| What the page does | 1.2 x MAD | 5 x MAD | **in use** |
| --- | --- | --- | --- |
| normal noise | 3.8% | 10.1% | 10.7% |
| one run in seven is slowed | 4.6% | 12.7% | 19.6% |
| one picture of three | 3.0% | 7.5% | 9.0% |
| more for one visit in four, or in seven | 0.0% | 0.0% | 3.0% |

More runs do not lower it, because the spread of a session grows with its runs.
What lowers it is a page that serves everybody the same.

The rule does not rescue script time. The same command on a register of three
unchanged pages, 22 sessions each, taken on the laptop of section 11.1 while other
work ran on it, calls 67% to 73% of the pairs a change at 1.2 x MAD, 30% to 38% at
5 x MAD, and 26% to 32% with the rule in use. The medians themselves strayed from
25 to 57 ms on one page. The other five metrics were the same in every session.
What a machine that does nothing else would give has not been measured.

## 12. What is open, and what was decided

### 12.1 Open

- **Nobody outside has read this document** and said what is wrong with it. Until
  someone has, it is a draft, and every document Balise prints says so.
- **There is no pinned container yet.** No image is published, so every session is
  taken outside one, is marked for it, and is not audit evidence (section 3).
- **Script time does not reproduce** (section 11.1).
- **There is no French text.** This document is kept in English in the repository.
  What a public buyer reads has to be in French.
- **The finding thresholds** (section 1.2). A finding is raised as a caution at 40%
  of a type's covered decoded bytes unexecuted, 20% of the page in third parties,
  50% in images, 10% in fonts, 15% in one response, or the 50th percentile of
  EcoIndex's published distribution. Each rises to a breach at 60%, 35%, 65%, 20%,
  25% and the 75th percentile respectively, and nothing is raised below 50 KB. They
  decide what is called a problem on a service whose owner may never have asked to
  be measured. They are held in `PROVISIONAL_FINDING_THRESHOLDS` in
  `measure-core`, and a caller may supply its own.
- **What a comparison between services may be made on** (section 10.2). A rank would
  be taken on transferred page weight, which is one metric standing in for a page's
  cost. The reference model's estimate, the EcoIndex score, or no rank at all are
  the alternatives.

### 12.2 Decided

The numbers are those the questions had while they were open.

| | Question | Answer | Reasons |
| --- | --- | --- | --- |
| 1 | How large a noise floor is | The rule of section 7, without a factor | [0019](DECISIONS/0019-the-noise-floor-is-the-spread-of-the-last-sessions.md) |
| 2 | How much history it takes | 10 sessions, of the last 20 | 0019 |
| 12 | Whether it has a minimum | No. Zero is a floor | 0019 |
| 18 | Whether it covers what moves between sessions | No. Such a metric gets no verdict | 0019 |
| 4 | Where the grades change | At 5% and 15% of the median | [0020](DECISIONS/0020-a-grade-says-how-far-another-session-could-lie.md) |
| 3 | The numbers of the profiles | Those of section 4. Other numbers are another profile, with a name of its own | [0021](DECISIONS/0021-the-parameters-of-the-method-stand.md) |
| 5 | How many runs make a session | 5, and never fewer than 3 | 0021 |
| 6 | When DOM nodes are counted | At network idle | 0021 |
| 7 | Whether response headers are transferred bytes | Yes, they cross the wire | 0021 |
| 8 | Whose an address without a readable host is | The service's own. The runner records none | 0021 |
| 9 | The default grid intensity | 56 gCO2e/kWh for France, the average co2.js carried in 2024 | 0021 |
| 10 | The default reference model | SWD 4.0. `balise.yml` can name another, and every document carries that file | 0021 |
| 11 | How long captures are kept | The tool deletes none | 0021 |
| 14 | Whether coverage is captured on a measured run | No. The fingerprint sets apart a session that has it | 0021 |
| 17 | The thresholds and the wording of commitments | The supplier's, in `dossier.yml` | 0021 |

On 14: V8's precise coverage instruments execution, so it can move script time. On
the fixture page that runs scripts, 28 alternated pairs of loads gave 22.9 ms (MAD
4.1) without coverage and 25.5 ms (MAD 5.9) with it, a difference smaller than the
spread. A heavier page has not been tried.

## 13. Versions

**1.0-draft.3**, 26 December 2026.

- Section 3: windows a page opens by itself stay shut. Until now they were opened and
  loaded beside the page, and nothing said so.
- Section 2 names what else a page can set going that is not in its figures.
- Sections 1.2 and 10.2 say that findings and rankings are defined and shown nowhere.

*Existing registers.* The figures of a page never held what its windows loaded. Its
scripts did share the processor with them, so on a page that opens windows script
time can fall from now on, and a page that does something else when it is refused
one is measured doing that. Every other page is measured as before.

**1.0-draft.2**, 26 December 2026.

- Section 7: the noise floor is a spread, no longer 1.2 times the median of past
  MADs, and takes 10 sessions instead of 20.
- Section 9: grades go by the wider of a session's spread and the floor, no longer
  by the MAD of its runs.
- Section 1: what a page makes itself (`blob:`) is not counted.
- Section 11: the test no longer expects script time to fail. It reports it, and
  11.1 says what it takes to be judged again.
- Section 12: fifteen of the eighteen questions are answered. No number in use
  changed by that.

*Existing registers.* Runs and captures are what a register keeps, and they are as
they were. Floors, grades and verdicts are worked out when it is read, so with this
version they follow the new rules, also for sessions recorded under 1.0-draft.
Verdicts can turn from a change into none, and grades can fall. A session whose
page made files of its own counts them as requests, so on such a page the first
session after the update can show fewer.

*Existing documents.* They keep what they say. The tool checks their evidence as
before, and names the template that drew them when it is no longer its own.

**1.0-draft**, up to 25 December 2026. Section 1.3 lists what its records got wrong.
