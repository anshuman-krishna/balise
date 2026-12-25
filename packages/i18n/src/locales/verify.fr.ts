import type { verify as en } from './verify.en.js';

export const verify: typeof en = {
  problems: { one: '{count} problème', other: '{count} problèmes' },
  register: {
    chain: 'chaîne',
    chainIntact: 'chaque maillon tient, dernière empreinte {head}',
    captures: 'captures',
    capturesOk: { one: '{count} conforme à son empreinte', other: '{count} conformes à leur empreinte' },
    metrics: 'valeurs',
    metricsOk: {
      one: '{count} recalculée depuis les captures, et égale',
      other: '{count} recalculées depuis les captures, toutes égales',
    },
    entry: 'entrée {sequence}',
    findings: {
      'payload-hash-mismatch': 'son contenu a été changé après son enregistrement',
      'entry-hash-mismatch': 'son empreinte ne découle pas de ce qu’elle dit',
      'prev-hash-mismatch': 'elle ne suit pas l’entrée précédente',
      'sequence-out-of-order': 'son numéro ne suit pas le précédent',
      'organization-mismatch': 'elle appartient à une autre organisation',
      captureMissing: 'relevé {run} : la capture manque',
      captureAltered: 'relevé {run} : la capture a été changée',
      metric: 'relevé {run}, {metric} : {recorded} enregistré, la capture donne {recomputed}',
      unreadable: 'illisible ({detail})',
    },
  },
  document: {
    title: '{kind}, {service}, par {supplier}, {date}',
    evidence: 'preuves',
    page: 'pages',
    unreadable: 'ce dont le document est tiré ne se lit pas ({detail})',
    sameHtml: 'chaque mot et chaque octet est ce que donnent les preuves',
    samePdf: {
      one: 'chaque mot de sa page est ce que donnent les preuves',
      other: 'chaque mot de ses {count} pages est ce que donnent les preuves',
    },
    differs: {
      one: '{count} endroit ne dit pas ce que donnent les preuves',
      other: '{count} endroits ne disent pas ce que donnent les preuves',
    },
    look: 'les mots sont ce que donnent les preuves, et le fichier a pourtant été modifié',
    template: 'fait par une version dont celle-ci ne sait pas dessiner les pages (gabarit {template})',
    notDrawn: 'impossibles à dessiner : les preuves sont incomplètes',
    findings: {
      withheld: 'l’entrée {sequence} ({subject}) concerne ce document, et son contenu en a été retiré',
      stray: 'une capture n’appartient à aucune séance citée ({digest})',
      dated: 'le document est daté du {at}, avant la dernière entrée qu’il porte ({last})',
    },
    onPage: 'page {page}',
    nothing: 'rien',
    more: { one: 'et {count} autre endroit', other: 'et {count} autres endroits' },
    verdicts: {
      holds: 'ce document dit ce que donnent ses preuves.',
      fails: 'ce document ne tient pas.',
      undecided: 'les preuves tiennent. si les pages disent la même chose se vérifie avec la version qui les a faites.',
    },
  },
};
