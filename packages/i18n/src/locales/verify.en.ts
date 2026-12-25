// what a check of a register or of a document says, on the command line and on the screen.

export const verify = {
  problems: { one: '{count} problem', other: '{count} problems' },
  register: {
    chain: 'chain',
    chainIntact: 'every link holds, last hash {head}',
    captures: 'captures',
    capturesOk: { one: '{count} matches its hash', other: '{count} match their hash' },
    metrics: 'values',
    metricsOk: {
      one: '{count} recomputed from the captures, and equal',
      other: '{count} recomputed from the captures, all equal',
    },
    entry: 'entry {sequence}',
    findings: {
      'payload-hash-mismatch': 'its content was changed after it was recorded',
      'entry-hash-mismatch': 'its hash does not follow from what it says',
      'prev-hash-mismatch': 'it does not follow the entry before it',
      'sequence-out-of-order': 'its number does not follow the one before it',
      'organization-mismatch': 'it belongs to another organisation',
      captureMissing: 'run {run}: the capture is missing',
      captureAltered: 'run {run}: the capture was changed',
      metric: 'run {run}, {metric}: {recorded} recorded, the capture gives {recomputed}',
      unreadable: 'cannot be read ({detail})',
    },
  },
  document: {
    title: '{kind}, {service}, by {supplier}, {date}',
    evidence: 'evidence',
    page: 'pages',
    unreadable: 'what the document was made from cannot be read ({detail})',
    sameHtml: 'every word and every byte is what the evidence gives',
    samePdf: {
      one: 'every word of its page is what the evidence gives',
      other: 'every word of its {count} pages is what the evidence gives',
    },
    differs: {
      one: '{count} place does not say what the evidence gives',
      other: '{count} places do not say what the evidence gives',
    },
    look: 'the words are what the evidence gives, and the file was changed all the same',
    template: 'made by a version whose pages this one cannot draw (template {template})',
    notDrawn: 'cannot be drawn: the evidence is incomplete',
    findings: {
      withheld: 'entry {sequence} ({subject}) is about what the document covers, and its content was taken out',
      stray: 'a capture belongs to no session the document quotes ({digest})',
      dated: 'the document is dated {at}, before the last entry it carries ({last})',
    },
    onPage: 'page {page}',
    nothing: 'nothing',
    more: { one: 'and {count} more place', other: 'and {count} more places' },
    verdicts: {
      holds: 'this document says what its evidence gives.',
      fails: 'this document does not hold.',
      undecided:
        'the evidence holds. whether the pages say the same has to be checked with the version that made them.',
    },
  },
};
