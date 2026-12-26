import { describe, expect, it } from 'vitest';
import { askerOf, limiter, line, room } from '../src/limits.js';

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

describe('room', () => {
  it('has a place for one of each kind and a few in all, and gives it to the next when one leaves', () => {
    const enter = room({ each: 1, all: 2 });
    const leave = enter('a')!;
    expect(enter('a')).toBeNull();
    expect(enter('b')).not.toBeNull();
    expect(enter('c')).toBeNull();
    leave();
    expect(enter('b')).toBeNull();
    expect(enter('a')).not.toBeNull();
  });
});

describe('line', () => {
  it('lets a few in at a time, in the order they came, and one kind does not wait for another', async () => {
    const enter = line(2);
    const order: string[] = [];
    const leaving = new Map<string, () => void>();
    const come = (key: string, name: string) =>
      enter(key).then((leave) => {
        order.push(name);
        leaving.set(name, leave);
      });
    const all = [come('a', 'a1'), come('a', 'a2'), come('a', 'a3'), come('a', 'a4'), come('b', 'b1')];
    await Promise.all([all[0], all[1], all[4]]);
    expect(order).toEqual(['a1', 'a2', 'b1']);
    leaving.get('a2')!();
    await all[2];
    leaving.get('a1')!();
    await all[3];
    expect(order).toEqual(['a1', 'a2', 'b1', 'a3', 'a4']);
    for (const name of ['a3', 'a4']) leaving.get(name)!();
    // nobody is left, and two can go in again.
    await Promise.all([come('a', 'a5'), come('a', 'a6')]);
    expect(order.slice(5)).toEqual(['a5', 'a6']);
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
