import type { ReactNode } from 'react';
import { fill } from '@balise/i18n';
import type { Figure } from '@balise/evidence';
import type { Contents } from './contents.js';
import type { Words } from './words.js';

/** what every part of a document is given. */
export interface Drawn {
  contents: Contents;
  words: Words;
}

export function Section({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={className}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export interface Column {
  head: string;
  /** set on the right, in the mono face, so that digits line up. */
  figure?: boolean;
  width?: string;
  /** the language of its cells, where it is not the document's. it sits on the cell, because a pdf keeps no language inside one. */
  lang?: string;
}

/** the first cell of a row names it. on a narrow screen the table scrolls in a frame of its own, which the keyboard can reach. */
export function Table({ label, columns, rows }: { label: string; columns: readonly Column[]; rows: readonly { key: string; cells: ReactNode[] }[] }) {
  return (
    <div className="scroll" role="region" aria-label={label} tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index} scope="col" className={column.figure ? 'figure' : undefined} style={column.width === undefined ? undefined : { width: column.width }}>
                {column.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) => {
                const { figure, lang } = columns[index]!;
                const own = { className: figure ? 'figure' : undefined, lang };
                return index === 0 ? <th key={index} scope="row" {...own}>{cell}</th> : <td key={index} {...own}>{cell}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** a measured value and its spread. no figure is printed without this. */
export function Measured({ figure, words }: { figure: Figure; words: Words }) {
  const { value } = words;
  return (
    <span className="nowrap">
      {value(figure.median, figure.unit)} ± {value(figure.mad, figure.unit)}
    </span>
  );
}

/** terms and what they stand for, one to a line. */
export function Pairs({ rows, numbered }: { rows: readonly (readonly [string, ReactNode])[]; numbered?: boolean }) {
  return (
    <dl className={numbered ? 'pairs numbered' : 'pairs'}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface FactEntry {
  label: string;
  /** one line, or several. */
  value: string | readonly string[];
  detail?: string;
}

interface Cover {
  /** who puts the document forward, and what for. */
  party: string;
  partyLine: string;
  /** references, one per line. */
  references: readonly string[];
  lede: string;
  facts: readonly FactEntry[];
  /** what a reader has to know before the figures, each already in full. */
  notices: readonly string[];
  children?: ReactNode;
}

/** the first page, which every document has in the same order. */
export function CoverPage({ contents, words, party, partyLine, references, lede, facts, notices, children }: Drawn & Cover) {
  const { t, day } = words;
  const { evidence, dossier } = contents;
  return (
    <header>
      <div className="masthead">
        <div>
          <p className="party">{party}</p>
          <p className="mono soft">{partyLine}</p>
        </div>
        <div className="mono soft references">
          {references.map((reference) => (
            <p key={reference}>{reference}</p>
          ))}
          <p>{fill(t.masthead.issued, { date: day(evidence.generatedAt) })}</p>
        </div>
      </div>
      <p className="mono kind">
        {t.kinds[evidence.kind]}
        {dossier.example ? ` (${t.exampleMark})` : ''}
      </p>
      <h1>{t.titles[evidence.kind]}</h1>
      <p className="lede">{lede}</p>
      {children}
      <dl className="facts">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            {[fact.value].flat().map((line) => (
              <dd key={line}>{line}</dd>
            ))}
            {fact.detail === undefined ? null : <dd className="detail">{fact.detail}</dd>}
          </div>
        ))}
      </dl>
      <Section title={t.notices.title} className="notices">
        <ul>
          {notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      </Section>
    </header>
  );
}
