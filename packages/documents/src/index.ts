export { answersTemplate, packReference, readAnswersFile } from './answers.js';
export { dossierTemplate, readDossier, type Dossier } from './dossier.js';
export type { FileIssue } from './filled-in.js';
export {
  digestOf,
  DocumentEvidence,
  DocumentKind,
  gatherEvidence,
  Period,
  TEMPLATE,
  type DocumentRequest,
} from './evidence.js';
export { FilesUnreadable, readContents, type Contents } from './contents.js';
export { renderDocument } from './render.js';
export type { Fonts } from './style.js';
export {
  checkHtml,
  continues,
  holds,
  NotADocument,
  type Continuity,
  type EvidenceCheck,
  type EvidenceFinding,
  type PageCheck,
} from './verify.js';
export { dayOf } from './words.js';
