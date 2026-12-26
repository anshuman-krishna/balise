export { ANSWERS_FILE, answersTemplate, packReference, readAnswersFile, type GivenAnswer } from './answers.js';
export { DOSSIER_FILE, dossierTemplate, readDossier, type Dossier } from './dossier.js';
export {
  digestOf,
  DocumentEvidence,
  DocumentKind,
  gatherEvidence,
  Period,
  periodProblem,
  TEMPLATE,
  type DocumentRequest,
} from './evidence.js';
export { FilesUnreadable, readAnswers, readContents, readFiles, type Contents } from './contents.js';
export { renderDocument } from './render.js';
export type { Fonts } from './style.js';
export { tellDifferences, tellDocument, tellRegister, titleOf, type Told, type ToldDifference } from './told.js';
export {
  checkHtml,
  continues,
  holds,
  NotADocument,
  verdictOf,
  type Continuity,
  type EvidenceCheck,
  type EvidenceFinding,
  type PageCheck,
} from './verify.js';
export { dayOf } from './words.js';
