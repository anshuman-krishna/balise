import { sha256 as digest } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { LedgerEntry } from '@balise/schemas';
import { canonicalise } from './canonical.js';

// not node:crypto, so that the same code verifies a register in a browser.
export function sha256(input: string | Uint8Array): string {
  return bytesToHex(digest(typeof input === 'string' ? utf8ToBytes(input) : input));
}

/** the hash of the recorded facts alone. */
export function payloadHashOf(payload: Record<string, unknown>): string {
  return sha256(canonicalise(payload));
}

/**
 * the hash of the entry as a link in the chain. it covers the payload through
 * its own hash, so an entry whose payload is withheld still verifies as a link.
 */
export function entryHashOf(entry: Omit<LedgerEntry, 'entryHash' | 'payload'>): string {
  return sha256(
    canonicalise({
      organizationId: entry.organizationId,
      sequence: entry.sequence,
      kind: entry.kind,
      refId: entry.refId,
      createdAt: entry.createdAt,
      payloadHash: entry.payloadHash,
      prevHash: entry.prevHash,
      supersedes: entry.supersedes,
    }),
  );
}
