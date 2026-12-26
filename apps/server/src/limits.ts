import { isIP } from 'node:net';

export interface Limit {
  /** how many at once, */
  burst: number;
  /** and how many seconds until one more. */
  seconds: number;
}

export interface Limiter {
  /** how many seconds this key has to wait. 0 when it may go ahead, which counts as one. */
  wait: (key: string) => number;
  /** how many keys are remembered. */
  readonly size: number;
}

/**
 * a key is forgotten as soon as it could do everything again, and when there are
 * too many, the one that was quiet longest goes first: a stranger with many
 * addresses costs no memory, and nobody's address is kept for longer than it counts.
 */
export function limiter({ burst, seconds }: Limit, now: () => number = Date.now, keys = 10_000): Limiter {
  const seen = new Map<string, { left: number; at: number }>();
  const forget = (at: number) => {
    for (const [key, { at: last }] of seen) {
      if (at - last < burst * seconds * 1_000 && seen.size <= keys) return;
      seen.delete(key);
    }
  };
  return {
    wait: (key) => {
      const at = now();
      const before = seen.get(key) ?? { left: burst, at };
      const left = Math.min(burst, before.left + (at - before.at) / 1_000 / seconds);
      // back in at the end, so that the first one is always the quietest.
      seen.delete(key);
      seen.set(key, { left: left < 1 ? left : left - 1, at });
      forget(at);
      return left < 1 ? Math.ceil((1 - left) * seconds) : 0;
    },
    get size() {
      return seen.size;
    },
  };
}

/** an ipv4 address as itself, also where a socket writes it as an ipv6 one. */
export const plainAddress = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '');

/** what one visitor counts as. an ipv6 customer has a whole /64 to ask from. */
export function askerOf(address: string): string {
  const plain = plainAddress(address);
  if (isIP(plain) !== 6) return plain;
  const [head = '', tail = ''] = plain.split('::');
  const groups = head.split(':').filter(Boolean);
  const rest = tail.split(':').filter(Boolean);
  const full = plain.includes('::') ? [...groups, ...Array<string>(8 - groups.length - rest.length).fill('0'), ...rest] : groups;
  return full.slice(0, 4).join(':');
}
