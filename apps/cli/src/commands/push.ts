import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONFIG_FILE, readConfig } from '@balise/budgets';
import { ANSWERS_FILE, DOSSIER_FILE, readAnswersFile, readDossier } from '@balise/documents';
import { fill, fillCount } from '@balise/i18n';
import { openFileRegister, REGISTER_FOLDER } from '@balise/ledger/file';
import { rgesn2024v2 as pack } from '@balise/rule-packs';
import { UsageError, type Session } from '../io.js';
import { shortHash } from '../print.js';
import { connect, pushAll, remoteOf } from '../remote.js';
import { fileProblems } from '../workspace.js';

/** sends the register of a folder to the server, and beside it the files its people filled in. */
export async function push(session: Session, folder: string): Promise<number> {
  const { io, t, locale } = session;
  const { errors, push: strings } = t.cli;
  const remote = remoteOf(session);
  if (remote === null) throw new UsageError(errors.noServer);
  // read first: a file the server would refuse is refused here, with its lines.
  const files = await filesOf(session, folder);

  const { sent, head } = await pushAll(session, remote, openFileRegister(join(folder, REGISTER_FOLDER)));
  const server = remote.url.origin;
  io.out(sent === 0 ? fill(strings.nothing, { server }) : fillCount(locale, strings.sent, sent, { server }));
  if (head !== null) io.out(fill(strings.head, { sequence: head.sequence, hash: shortHash(head.entryHash) }));
  const client = connect(session, remote);
  for (const [name, text] of files) await client.putFile(name, text);
  if (files.length > 0) io.out(fill(strings.files, { files: files.map(([name]) => name).join(', ') }));
  return 0;
}

async function filesOf(session: Session, folder: string): Promise<[string, string][]> {
  const { locale } = session;
  const read = (name: string) =>
    readFile(join(folder, name), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
  const [config, dossier, answers] = await Promise.all([CONFIG_FILE, DOSSIER_FILE, ANSWERS_FILE].map(read));
  const found: [string, string][] = [];
  const keep = (name: string, text: string, result: { status: string; issues?: { line: number; message: string }[] }) => {
    if (result.issues !== undefined) throw new UsageError(fileProblems(session, name, result.issues));
    found.push([name, text]);
  };
  if (config == null) return found;
  const parsed = readConfig(config, locale);
  keep(CONFIG_FILE, config, parsed);
  if (dossier != null && parsed.status === 'ok') keep(DOSSIER_FILE, dossier, readDossier(dossier, parsed.config, locale));
  if (answers != null) keep(ANSWERS_FILE, answers, readAnswersFile(answers, pack, locale));
  return found;
}
