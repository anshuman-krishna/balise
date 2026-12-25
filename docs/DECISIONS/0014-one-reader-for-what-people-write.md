# 0014. One reader for the files people write

- **Status**: Accepted
- **Date**: 2026-12-25
- **Area**: configuration, documents

## Context

`balise.yml` was read by a parser written in this repository over a small part of
yaml. It was meant to refuse whatever it did not understand. Then `dossier.yml`
and `reponses.yml` arrived with sentences in them, and it misread some of what it
should have refused:

- after an apostrophe, the comment at the end of a line became part of the text;
- a quote that was never closed was kept as a character of the text, and so was
  whatever followed a closed one;
- a clause numbered `12.30` was read as the number 12.3 and printed that way.

Each of these ends in a document that says something nobody wrote.

## Decision

- The `yaml` library reads the syntax. Every value stays the text it was written
  as, and the schema of each file says how a field reads.
- Anchors, aliases, type tags, merge keys, a second document and keys that are
  not plain words are still refused.
- The three files go through one function, `readFilled` in `packages/budgets`.
  What it refuses carries its line, names the criterion where there is one, and
  is worded in French and in English.
- `reference_model` has to name a model this version carries. An unknown one used
  to be found out after the measurement.

## Consequences

- A private package depends on `yaml`, which depends on nothing. The five
  published packages do not have it.
- Text over several lines (`>` and `|`) can be written now.
- `null` and `~` count as nothing written, and a field that needs a value refuses
  them.
- A syntax error stops the reading at the first one. Everything else that is
  wrong with a file is still said at once.
- A document made from a file with one of the misreadings above would come out
  different today. None had been handed over.

## Alternatives considered

**Correcting the parser.** Every correction found the next case, and the syntax
of quotes alone is longer than the parser was.

**Reading typed values and turning them back into text.** `12.30` is 12.3 by then.
