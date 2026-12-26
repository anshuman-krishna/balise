import { describe, expect, it } from 'vitest';
import { askerOf, limiter } from '../src/limits.js';

describe('limiter', () => {
  it('lets so many through at once, then one at a time, and says how long to wait', () => {
    let now = 0;
    const { wait } = limiter({ burst: 3, seconds: 10 }, () => now);
    expect([wait('a'), wait('a'), wait('a'), wait('a')]).toEqual([0, 0, 0, 10]);
    expect(wait('b')).toBe(0);
    now = 4_000;
    expect(wait('a')).toBe(6);
    now = 10_000;
    expect([wait('a'), wait('a')]).toEqual([0, 10]);
    now = 1_000_000;
    expect([wait('a'), wait('a'), wait('a'), wait('a')]).toEqual([0, 0, 0, 10]);
  });

  it('remembers a key for as long as it counts, and no more keys than it was told', () => {
    let now = 0;
    const visitors = limiter({ burst: 2, seconds: 30 }, () => now, 3);
    visitors.wait('a');
    now = 30_000;
    visitors.wait('b');
    expect(visitors.size).toBe(2);
    now = 60_000;
    visitors.wait('c');
    expect(visitors.size).toBe(2);
    visitors.wait('b');
    visitors.wait('b');
    visitors.wait('d');
    visitors.wait('e');
    expect(visitors.size).toBe(3);
    // c was quiet longest and made room. b has used its two.
    expect(visitors.wait('b')).toBeGreaterThan(0);
  });
});

describe('askerOf', () => {
  it.each([
    ['203.0.113.9', '203.0.113.9'],
    ['::ffff:203.0.113.9', '203.0.113.9'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
    ['2001:db8:1:2::9', '2001:db8:1:2'],
    ['2001:db8::1', '2001:db8:0:0'],
    ['::1', '0:0:0:0'],
  ])('counts %s as %s', (address, asker) => expect(askerOf(address)).toBe(asker));
});
