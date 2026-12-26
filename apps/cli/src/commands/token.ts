import { resolve } from 'node:path';
import { fill } from '@balise/i18n';
import { openData, Tenant, type Scope } from '@balise/server';
import { UsageError, type Session } from '../io.js';
import { table, when } from '../print.js';

export type TokenCommand = { data: string } & (
  | { action: 'create'; organization: string; scopes: Scope[]; name: string; days: number }
  | { action: 'list' }
  | { action: 'revoke'; id: string }
);

export async function token(session: Session, command: TokenCommand): Promise<number> {
  const { io, t, locale } = session;
  const { errors, token: strings } = t.cli;
  const { tokens } = await openData(resolve(io.cwd, command.data), io.now);

  if (command.action === 'create') {
    const { scopes, name, days } = command;
    const organization = Tenant.safeParse(command.organization);
    if (!organization.success) throw new UsageError(errors.badOrganization);
    const { token: secret, issued } = await tokens.create({ organization: organization.data, scopes, name, days });
    io.out(secret);
    io.out(fill(strings.created, { organization: organization.data, until: when(issued.expiresAt, locale) }));
    return 0;
  }
  if (command.action === 'revoke') {
    if (!(await tokens.revoke(command.id))) throw new UsageError(fill(errors.noSuchToken, { id: command.id }));
    io.out(fill(strings.revoked, { id: command.id }));
    return 0;
  }
  const rows = (await tokens.list()).map(({ id, organization, scopes, name, expiresAt, revokedAt }) => {
    const over = revokedAt === undefined && Date.parse(expiresAt) <= io.now().getTime();
    const state = revokedAt === undefined ? (over ? strings.expired : strings.until) : strings.withdrawn;
    return [id, organization, scopes.join(','), name, fill(state, { date: when(revokedAt ?? expiresAt, locale) })];
  });
  io.out(rows.length === 0 ? strings.none : table(rows));
  return 0;
}
