import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

function blocks(family: 'ipv4' | 'ipv6', networks: readonly string[]): BlockList {
  const list = new BlockList();
  for (const network of networks) {
    const [address, prefix] = network.split('/') as [string, string];
    list.addSubnet(address, Number(prefix), family);
  }
  return list;
}

/** what the registry of special-purpose addresses keeps off the public internet. */
const SPECIAL_V4 = blocks('ipv4', [
  ...['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24'],
  ...['192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24'],
  ...['224.0.0.0/4', '240.0.0.0/4'],
  // looks public, and is where azure answers the machines it runs.
  '168.63.129.16/32',
]);
/** the one block public ipv6 addresses are given out from, */
const GLOBAL_V6 = blocks('ipv6', ['2000::/3']);
/** and what in it is not public, or carries an ipv4 address somebody chose. */
const SPECIAL_V6 = blocks('ipv6', ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']);

/**
 * whether an address is on the public internet. ipv6 goes by what is allowed:
 * the ways of writing an ipv4 address inside an ipv6 one are too many to list.
 */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !SPECIAL_V4.check(address, 'ipv4');
    case 6:
      return !address.includes('%') && GLOBAL_V6.check(address, 'ipv6') && !SPECIAL_V6.check(address, 'ipv6');
    default:
      return false;
  }
}

/** what this machine answers to. a public address can be one of them, with everything that listens behind it. */
export const ownAddresses = (): string[] =>
  Object.values(networkInterfaces()).flatMap((addresses) => (addresses ?? []).map(({ address }) => address));

/** compared as addresses: the same one can be written in several ways. */
export function isOneOf(address: string, known: readonly string[]): boolean {
  const list = new BlockList();
  for (const one of known) list.addAddress(one, isIP(one) === 6 ? 'ipv6' : 'ipv4');
  return list.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}
