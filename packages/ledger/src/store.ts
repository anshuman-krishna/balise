import type { LedgerEntry, OrganizationId } from '@balise/schemas';

/** where a chain ends. the next entry needs no more of it. */
export type Position = Pick<LedgerEntry, 'sequence' | 'entryHash'>;

/**
 * where a chain is kept. there is no update and no delete here to call.
 *
 * `extend` hands over the current head and stores what comes back, as one step:
 * two appends that both read the same head would fork the chain.
 */
export interface LedgerStore {
  head(organizationId: OrganizationId): Promise<LedgerEntry | undefined>;
  /** in sequence order, from `fromSequence` inclusive. */
  read(organizationId: OrganizationId, fromSequence?: number): Promise<readonly LedgerEntry[]>;
  extend(
    organizationId: OrganizationId,
    next: (head: Position | undefined) => LedgerEntry,
  ): Promise<LedgerEntry>;
}

export function createMemoryStore(): LedgerStore {
  const chains = new Map<string, LedgerEntry[]>();
  const chain = (organizationId: OrganizationId) => chains.get(organizationId) ?? [];

  return {
    head: async (organizationId) => chain(organizationId).at(-1),
    read: async (organizationId, fromSequence = 0) =>
      chain(organizationId).filter((entry) => entry.sequence >= fromSequence),
    extend: async (organizationId, next) => {
      const entry = next(chain(organizationId).at(-1));
      chains.set(organizationId, [...chain(organizationId), entry]);
      return entry;
    },
  };
}
