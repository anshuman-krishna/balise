# 0013. A document carries its evidence

- **Status**: Accepted
- **Date**: 2026-12-25
- **Area**: documents, evidence

## Context

The buyer of a public service receives a file, often weeks later, and has no
account here. The document screens printed a verification address nobody serves
and drew a QR code that led nowhere. What a buyer can want to know is whether the
figures on the page are the ones that were measured.

## Decision

- A document is drawn from its evidence and from nothing else: the entries of the
  register, the captures of the sessions it quotes, `balise.yml` and
  `dossier.yml` to the letter, a language, a date and the number of the template.
  The same evidence gives the same page, byte for byte.
- The evidence travels inside the file, in a data block of the HTML and as an
  attachment of the PDF. Entries that do not concern the document are there
  without their content: the chain can still be followed over them.
- Checking a document is doing the work again. The chain, the captures and every
  value are recomputed, the page is drawn again, and each passage that differs is
  named with its section and its page.
- The PDF is printed by the pinned Chromium, which gives the same bytes for the
  same page on the same platform. Its text is always compared. Its drawings are
  compared where that browser is installed, and the result says when they were not.
- `TEMPLATE` is raised whenever the same evidence would give another page. A test
  holds the digests of six documents to it.

## Consequences

- A file weighs about 600 KB, most of it the three embedded typefaces.
- The buyer sees how long the register is, and the date, the kind and the subject
  of every entry in it, also of those whose content is withheld.
- A register rewritten from start to end before the first document was handed over
  passes. The documents say so. A hash noted on the day, or an earlier document,
  closes that door from then on.
- A check needs the tool. It works offline and asks nobody.
- Nothing here says who drew the document up. A signature or a timestamp can be put
  on top of the file, and neither would replace the check.

## Alternatives considered

**An address that confirms the document.** It works as long as the supplier keeps
it up, and it asks the party being checked.

**Signing the figures.** A signature says who wrote a number, and nothing about
where the number came from.

**PDF/A-3**, the archival format that allows attachments. The file is not validated
against it, so no document claims it.
