import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { openFileRegister, REGISTER_FOLDER, type FileRegister } from '@balise/ledger/file';
import type { OrganizationId } from '@balise/schemas';
import { openTokens, Tenant, type TokenFile } from './tokens.js';

/** one organisation's part of the disk: its register, and beside it the files its people fill in. */
export interface Holding {
  register: FileRegister;
  folder: string;
}

export interface DataFolder {
  tokens: TokenFile;
  holdingOf: (organization: OrganizationId) => Holding;
}

/** what a server keeps: the tokens it gave out, and for each organisation the folder a laptop has. */
export async function openData(folder: string, now?: () => Date): Promise<DataFolder> {
  const registers = join(folder, 'registers');
  // the figures of customers. no other account of the machine has to read them.
  await mkdir(registers, { recursive: true, mode: 0o700 });
  // one for each, because a register puts its own writes in a row.
  const holdings = new Map<OrganizationId, Holding>();
  return {
    tokens: openTokens(join(folder, 'tokens.json'), now),
    holdingOf: (organization) => {
      const known = holdings.get(organization);
      if (known !== undefined) return known;
      // parsed first: it is part of a path here.
      const own = join(registers, Tenant.parse(organization));
      const holding = { register: openFileRegister(join(own, REGISTER_FOLDER)), folder: own };
      holdings.set(organization, holding);
      return holding;
    },
  };
}
