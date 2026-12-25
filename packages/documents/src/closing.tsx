import { THROTTLE_PROFILES, type EnvironmentFingerprint } from '@balise/schemas';
import {
  CONFIDENCE_THRESHOLDS,
  NOISE_FLOOR_MIN_HISTORY,
  NOT_REPRODUCIBLE,
  PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR,
  UNPINNED,
} from '@balise/measure-core';
import { DEFAULT_GRID, METHODOLOGY_IN_FORCE, METHODOLOGY_VERSION } from '@balise/evidence';
import { fill } from '@balise/i18n';
import { canonicalise } from '@balise/ledger';
import { estimateOf, quotedSessions, type Contents } from './contents.js';
import { digestOf } from './evidence.js';
import { pageName } from './measured.js';
import { Pairs, Section, Table, type Drawn } from './parts.js';
import type { Words } from './words.js';

/** what a reader has to know before the figures of any of the three documents. */
export function commonNotices(contents: Contents, words: Words): string[] {
  const { t, count, metric } = words;
  const { dossier, pages } = contents;
  const names = (which: Contents['pages']) => which.map((page) => pageName(page, contents, words)).join(', ');
  const quoted = quotedSessions(contents);
  const unpinned = quoted.filter((session) => !session.auditable);
  const unmeasured = pages.filter((page) => page.current === null);
  const noFloor = pages.filter(
    ({ current }) => current !== null && current.reading.figures.transferred_bytes.floor.status !== 'established',
  );
  return [
    ...(dossier.example ? [fill(t.notices.example, { supplier: dossier.supplier, buyer: dossier.buyer })] : []),
    ...(METHODOLOGY_IN_FORCE ? [] : [fill(t.notices.draft, { version: METHODOLOGY_VERSION })]),
    ...(unpinned.length === 0 ? [] : [count(t.notices.unpinned, unpinned.length, { all: quoted.length })]),
    ...(unmeasured.length === 0 ? [] : [fill(t.notices.unmeasured, { pages: names(unmeasured) })]),
    ...(noFloor.length === 0
      ? []
      : [fill(t.notices.noFloor, { pages: names(noFloor), required: NOISE_FLOOR_MIN_HISTORY })]),
    ...(quoted.length === 0 ? [] : NOT_REPRODUCIBLE.map((id) => fill(t.notices.scriptTime, { metric: metric(id) }))),
  ];
}

const mono = (text: string) => <span className="mono">{text}</span>;

/** how someone who has only this file checks it, and what that check cannot see. */
export function Verify({ contents, words }: Drawn) {
  const { t, count } = words;
  const { evidence, dossier } = contents;
  const head = evidence.entries.at(-1)!;
  const captures = Object.keys(evidence.captures).length;
  return (
    <Section title={t.verify.title} className="whole">
      <p>{t.verify.body}</p>
      <p className="command mono">balise verify {t.verify.file}</p>
      {dossier.verify_at === undefined ? null : <p>{fill(t.verify.online, { address: dossier.verify_at })}</p>}
      <p>{t.verify.limits}</p>
      <Pairs
        rows={[
          [t.verify.evidence, mono(digestOf(evidence))],
          [fill(t.verify.head, { sequence: head.sequence }), mono(head.entryHash)],
          [
            t.verify.attached,
            mono(count(t.verify.attachedValue, captures, { sessions: count(t.verify.sessions, quotedSessions(contents).length) })),
          ],
        ]}
      />
    </Section>
  );
}

/** what the sessions were made with, one column for each environment. */
function Environments({ fingerprints, words }: { fingerprints: readonly EnvironmentFingerprint[]; words: Words }) {
  const { number } = words;
  const strings = words.t.method.environment;
  const mbps = (bytesPerSecond: number) => number((bytesPerSecond * 8) / 1024 / 1024, 2);
  const lines: [string, (fingerprint: EnvironmentFingerprint) => string][] = [
    [strings.browser, ({ browserBuild }) => browserBuild],
    [strings.container, ({ imageDigest }) => (imageDigest === UNPINNED ? strings.unpinned : imageDigest)],
    [
      strings.screen,
      ({ viewportWidth, viewportHeight, deviceScaleFactor }) =>
        fill(strings.screenValue, { width: viewportWidth, height: viewportHeight, density: deviceScaleFactor }),
    ],
    [
      strings.processor,
      ({ throttleProfile }) => {
        const { cpuThrottlingRate: rate } = THROTTLE_PROFILES[throttleProfile];
        return rate === 1 ? strings.processorNative : fill(strings.processorValue, { rate });
      },
    ],
    [
      strings.network,
      ({ throttleProfile }) => {
        const { network } = THROTTLE_PROFILES[throttleProfile];
        if (network === null) return strings.networkNative;
        const [down, up] = [mbps(network.downloadBytesPerSecond), mbps(network.uploadBytesPerSecond)];
        return fill(strings.networkValue, { down, up, latency: network.latencyMs });
      },
    ],
    [strings.region, ({ region }) => (region === UNPINNED ? strings.regionUnknown : region)],
    [strings.coverage, ({ coverageEnabled }) => (coverageEnabled ? strings.coverageOn : strings.coverageOff)],
  ];
  return (
    <Table
      label={words.t.method.environmentTitle}
      columns={[{ head: strings.profile, width: '54mm' }, ...fingerprints.map(({ throttleProfile }) => ({ head: throttleProfile }))]}
      rows={lines.map(([name, valueIn]) => ({
        key: name,
        cells: [name, ...fingerprints.map((fingerprint) => <span className="mono anywhere">{valueIn(fingerprint)}</span>)],
      }))}
    />
  );
}

function Method({ contents, words }: Drawn) {
  const { t, number, percent, locale } = words;
  const { points, environment, models } = t.method;
  const quoted = quotedSessions(contents);
  const fingerprints = [...new Map(quoted.map(({ value }) => [canonicalise(value.fingerprint), value.fingerprint!])).values()];
  const estimate = quoted[0] === undefined ? null : estimateOf(contents, quoted[0]);
  return (
    <Section title={t.method.title}>
      <p>{points.runs}</p>
      <p>
        {fill(points.floor, {
          factor: number(PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR, 1),
          history: NOISE_FLOOR_MIN_HISTORY,
        })}
      </p>
      <p>
        {fill(points.confidence, {
          high: percent(CONFIDENCE_THRESHOLDS.maxRelativeMadForHigh),
          medium: percent(CONFIDENCE_THRESHOLDS.maxRelativeMadForMedium),
        })}
      </p>
      <p>{points.icons}</p>
      {fingerprints.length === 0 ? null : (
        <>
          <h3>{t.method.environmentTitle}</h3>
          <Environments fingerprints={fingerprints} words={words} />
        </>
      )}
      <p className="note mono">
        {environment.methodology} {METHODOLOGY_VERSION}, {environment.tool} {contents.evidence.tool}
      </p>
      {estimate === null ? null : (
        <>
          <h3>{t.method.modelsTitle}</h3>
          {[...estimate.inBand, ...estimate.aside].map((model) => (
            <article key={model.id} className="whole model">
              <p>
                <span className="mono">
                  {model.id}@{model.specVersion}
                </span>
                , {model.id === estimate.reference.id ? models.reference : model.gCO2e === null ? models.aside : models.inBand}
              </p>
              <ul className="note">
                {model.assumptions.map((assumption) => (
                  <li key={assumption.id}>{locale === 'fr' ? assumption.textFr : assumption.textEn}</li>
                ))}
              </ul>
            </article>
          ))}
        </>
      )}
    </Section>
  );
}

/** the open questions of METHODOLOGY.md section 12 that weigh on this kind of document. */
function Decisions({ contents, words }: Drawn) {
  const { t, number, percent } = words;
  const { evidence, config, commitments } = contents;
  const { items } = t.decisions;
  const values = {
    factor: number(PROVISIONAL_NOISE_FLOOR_SCALING_FACTOR, 1),
    history: NOISE_FLOOR_MIN_HISTORY,
    high: percent(CONFIDENCE_THRESHOLDS.maxRelativeMadForHigh),
    medium: percent(CONFIDENCE_THRESHOLDS.maxRelativeMadForMedium),
    grid: DEFAULT_GRID.gCO2ePerKwh,
    model: config.referenceModel,
  };
  const numbers = (['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '12', '14', '17', '18'] as const).filter(
    (item) => item !== '17' || commitments.length > 0,
  );
  return (
    <Section title={t.decisions.title}>
      <p>{t.decisions.lede}</p>
      <Pairs numbered rows={numbers.map((item) => [item, fill(items[item], values)])} />
      {evidence.kind === 'declaration' ? <p>{items.tiers}</p> : null}
    </Section>
  );
}

function RegisterBehind({ contents, words }: Drawn) {
  const { t, count, moment, pass } = words;
  const { evidence, config, register, pages, dossier } = contents;
  const { headers } = t.register;
  const quoted = pages.filter((page) => page.current !== null);
  const shown = pages.reduce((total, page) => total + page.sessions.length, 0);
  const earlier = shown - quoted.length;
  const otherSettings = register.sessions.length - shown;
  const sealed = evidence.entries.filter((entry) => entry.payload === undefined);
  // a sealed measurement still shows its page, so what was left out can be told.
  const [ofThesePages, elsewhere] = [true, false].map((named) =>
    sealed.filter(({ kind, refId }) => kind === 'run' && config.scenarios.some(({ id }) => id === refId) === named),
  ) as [typeof sealed, typeof sealed];
  const lines = [
    ...(earlier === 0 ? [] : [count(t.register.earlier, earlier, { supplier: dossier.supplier })]),
    ...(otherSettings === 0 ? [] : [count(t.register.otherSettings, otherSettings)]),
    ...(sealed.length === 0 ? [] : [count(t.register.sealed, sealed.length)]),
    ...(elsewhere.length === 0
      ? []
      : [count(t.register.otherPages, elsewhere.length, { pages: [...new Set(elsewhere.map(({ refId }) => refId))].join(', ') })]),
    ...(ofThesePages.length === 0 ? [] : [count(t.register.later, ofThesePages.length)]),
    ...register.withdrawn.map(({ sequence, reason }) => fill(t.register.withdrawn, { sequence, reason })),
  ];
  return (
    <Section title={t.register.title}>
      <p>{t.register.lede}</p>
      {quoted.length === 0 ? null : (
        <Table
          label={t.register.title}
          columns={[
            { head: headers.entry, figure: true },
            { head: headers.date },
            { head: headers.what },
            { head: headers.runs, figure: true },
            { head: headers.hash, width: '62mm' },
          ]}
          rows={quoted.map((page) => {
            const session = page.current!;
            return {
              key: session.hash,
              cells: [
                session.sequence,
                <span className="nowrap">{moment(session.at)}</span>,
                fill(t.register.session, { page: page.label, profile: page.profile, pass: pass(page.pass) }),
                session.value.runs.length,
                <span className="mono anywhere">{session.hash}</span>,
              ],
            };
          })}
        />
      )}
      {lines.map((line) => (
        <p key={line} className="note">
          {line}
        </p>
      ))}
    </Section>
  );
}

/** what stands behind the figures: the same end for the three documents. */
export function Closing(drawn: Drawn) {
  return (
    <>
      <Method {...drawn} />
      <Decisions {...drawn} />
      <RegisterBehind {...drawn} />
    </>
  );
}
