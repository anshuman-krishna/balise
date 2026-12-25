import { tellRegister, type Told } from '@balise/documents';
import { verifyRegister } from '@balise/evidence';
import { fillCount } from '@balise/i18n';
import type { Session } from '../io.js';
import { table } from '../print.js';
import { readRecorded, type Workspace } from '../workspace.js';

export async function verify(session: Session, workspace: Workspace): Promise<number> {
  const { io, t, locale } = session;
  const strings = t.cli.verify;
  const { owner } = await readRecorded(session, workspace);
  const check = await verifyRegister(await workspace.register.read(owner), workspace.register.getCapture);

  io.out(fillCount(locale, strings.register, check.entries, { owner }));
  io.out(told(tellRegister(check, locale)));
  io.out(strings.limits);
  return check.findings.length === 0 ? 0 : 1;
}

/** what was checked, a line each, and under them everything that does not hold. */
export const told = ({ rows, problems }: Told): string =>
  problems.length === 0 ? table(rows) : `${table(rows)}\n\n${table(problems)}`;
