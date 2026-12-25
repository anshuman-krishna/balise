import { fill, type Counted } from '@balise/i18n';
import { Closing, commonNotices, Verify } from './closing.js';
import { CommitmentTable, Limits } from './commitments.js';
import { quotedSessions, readLimits } from './contents.js';
import { MeasuredPages } from './measured.js';
import { CoverPage, Section, type Drawn } from './parts.js';

/** the annex to an offer: what the pages weigh today, and what the supplier proposes to hold. */
export function Annexe({ contents, words }: Drawn) {
  const { t, day, count } = words;
  const { dossier, config, pages, commitments } = contents;
  const { facts } = t;
  const limits = readLimits(contents);
  const measured = pages.filter((page) => page.current !== null).length;
  const days = [...new Set(quotedSessions(contents).map(({ at }) => day(at)))];
  const verdicts = (...which: string[]) => limits.readings.filter(({ assessment }) => which.includes(assessment.status)).length;
  const signed = commitments.filter((commitment) => commitment.signed).length;
  const list = (...parts: [number, Counted][]) => {
    const lines = parts.filter(([some]) => some > 0).map(([some, forms]) => count(forms, some));
    return lines.length === 0 ? facts.none : lines;
  };

  return (
    <>
      <CoverPage
        {...{ contents, words }}
        party={dossier.supplier}
        partyLine={fill(t.masthead.supplier, { buyer: dossier.buyer })}
        references={dossier.tender === undefined ? [] : [fill(t.masthead.tender, { reference: dossier.tender })]}
        lede={fill(t.ledes.annexe, { service: config.service, supplier: dossier.supplier })}
        facts={[
          { label: facts.pages, value: fill(facts.pagesValue, { measured, all: pages.length }) },
          {
            label: facts.measuredOn,
            value: days.length < 2 ? (days[0] ?? facts.none) : fill(facts.between, { from: days[0]!, to: days.at(-1)! }),
          },
          {
            label: facts.limits,
            value: list(
              [verdicts('conforme', 'warn'), facts.held],
              [verdicts('breach'), facts.exceeded],
              [verdicts('non_evalue'), facts.unevaluated],
            ),
          },
          {
            label: facts.commitments,
            value: list([signed, facts.signed], [commitments.length - signed, facts.proposed]),
          },
        ]}
        notices={commonNotices(contents, words)}
      />
      <Verify {...{ contents, words }} />
      <MeasuredPages {...{ contents, words }} limits={limits.readings} />
      <Limits {...{ contents, words, limits }} />
      <Section title={t.commitments.title}>
        <p>{t.commitments.lede}</p>
        {commitments.length === 0 ? <p>{t.commitments.none}</p> : <CommitmentTable words={words} commitments={commitments} />}
      </Section>
      <Closing {...{ contents, words }} />
    </>
  );
}
