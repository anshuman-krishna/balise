import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { BudgetConfig, OrganizationId } from '@balise/schemas';
import { fill } from '@balise/i18n';
import { CONFIG_FILE, readConfig, type FileIssue } from '@balise/budgets';
import { openFileRegister, REGISTER_FOLDER, type FileRegister } from '@balise/ledger/file';
import { readRegister, readSeries, type Register, type Series } from '@balise/evidence';
import { UsageError, type Session } from './io.js';
import { openRemoteRegister, remoteOf } from './remote.js';

export interface Workspace {
  folder: string;
  register: FileRegister;
  /** null when there is no balise.yml, which measuring one address does not need. */
  config: BudgetConfig | null;
}

export async function openWorkspace(session: Session, dir: string | undefined): Promise<Workspace> {
  const { io, locale } = session;
  const folder = dir === undefined ? io.cwd : isAbsolute(dir) ? dir : resolve(io.cwd, dir);
  const text = await readFile(join(folder, CONFIG_FILE), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const remote = remoteOf(session);
  const here = openFileRegister(join(folder, REGISTER_FOLDER));
  const register = remote === null ? here : openRemoteRegister(session, remote, here);
  if (text === null) return { folder, register, config: null };

  const result = readConfig(text, locale);
  if (result.status === 'invalid') throw new UsageError(fileProblems(session, CONFIG_FILE, result.issues));
  return { folder, register, config: result.config };
}

export const fileProblems = ({ t }: Session, file: string, issues: readonly FileIssue[]): string =>
  [fill(t.files.unreadable, { file }), ...issues.map((issue) => fill(t.files.line, { ...issue }))].join('\n');

/** a file someone filled in, as it stands. */
export async function readWritten({ t }: Session, { folder }: Workspace, file: string, command: string): Promise<string> {
  try {
    return await readFile(join(folder, file), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new UsageError(fill(t.cli.errors.noFile, { file, dir: folder, command }));
  }
}

/** writes a file that is not there yet, and never over one that is. */
export async function writeNew({ t }: Session, file: string, text: string): Promise<void> {
  try {
    await writeFile(file, text, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new UsageError(fill(t.cli.init.exists, { file }));
  }
}

export function requireConfig(session: Session, workspace: Workspace): BudgetConfig {
  if (workspace.config !== null) return workspace.config;
  throw new UsageError(fill(session.t.cli.errors.noConfig, { dir: workspace.folder }));
}

/** whose register this is: the owner of its first entry, and before there is one, the service. a server names a folder after it. */
export async function organizationOf(workspace: Workspace): Promise<OrganizationId> {
  const owner = await workspace.register.owner();
  return owner ?? (slug(workspace.config?.service ?? 'local').slice(0, 63) as OrganizationId);
}

export interface Recorded {
  owner: OrganizationId;
  register: Register;
  series: Series[];
}

export async function readRecorded(session: Session, workspace: Workspace): Promise<Recorded> {
  const owner = await workspace.register.owner();
  // a register on a server has an owner before it has an entry.
  const entries = owner === undefined ? [] : await workspace.register.read(owner);
  if (owner === undefined || entries.length === 0) throw new UsageError(fill(session.t.cli.errors.emptyRegister, { dir: workspace.folder }));
  const register = readRegister(entries);
  return { owner, register, series: readSeries(register) };
}

export function slug(text: string): string {
  const plain = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return plain === '' ? 'page' : plain;
}
