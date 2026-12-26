import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizationId } from '@balise/schemas';
import { adopt, append, verify } from '../src/chain.js';
import { openFileRegister, RegisterDamaged } from '../src/file-store.js';
import { sha256 } from '../src/hash.js';

const ORG = 'org_sextant' as OrganizationId;
const OTHER = 'org_autre' as OrganizationId;
const run = (refId: string, payload: Record<string, unknown> = {}) =>
  ({ organizationId: ORG, kind: 'run', refId, payload }) as const;

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-register-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('openFileRegister', () => {
  it('is empty before anything is recorded', async () => {
    const register = openFileRegister(folder);
    expect(await register.owner()).toBeUndefined();
    expect(await register.head(ORG)).toBeUndefined();
    expect(await register.read(ORG)).toEqual([]);
  });

  it('keeps what it was given, for whoever opens the folder next', async () => {
    const written = await append(openFileRegister(folder), run('run_0', { note: 'à é œ' }));
    const reopened = openFileRegister(folder);
    expect(await reopened.read(ORG)).toEqual([written]);
    expect(await reopened.owner()).toBe(ORG);
    expect((await verify(reopened, ORG)).status).toBe('intact');
  });

  it('finds the head behind a line longer than what it reads first', async () => {
    const register = openFileRegister(folder);
    await append(register, run('run_0'));
    const long = await append(register, run('run_1', { text: 'x'.repeat(300_000) }));
    expect(await register.head(ORG)).toEqual(long);
  });

  it('does not fork when two processes append at once', async () => {
    // two handles share nothing but the folder, as two processes would.
    const [one, two] = [openFileRegister(folder), openFileRegister(folder)];
    await Promise.all(
      Array.from({ length: 40 }, (_, index) => append(index % 2 === 0 ? one : two, run(`run_${index}`))),
    );
    expect(await verify(one, ORG)).toMatchObject({ status: 'intact', checkedCount: 40 });
    expect(await readdir(folder)).toEqual(['register.ndjson']);
  });

  it('takes over all the entries of one copy, or all those of the other', async () => {
    const copies = await Promise.all(
      ['a', 'b'].map(async (name) => {
        const copy = openFileRegister(join(folder, name));
        for (let index = 0; index < 20; index += 1) await append(copy, run(`${name}_${index}`));
        return copy.read(ORG);
      }),
    );
    const adopted = await Promise.all(copies.map((entries) => adopt(openFileRegister(folder), ORG, entries)));
    const first = adopted.findIndex(({ status }) => status === 'added');
    expect(adopted[1 - first]).toEqual({ status: 'ends-elsewhere', head: copies[first]!.at(-1) });
    expect(await openFileRegister(folder).read(ORG)).toEqual(copies[first]);
  });

  it('waits while the register is busy, and gives up on a lock nobody lets go of', async () => {
    // only the clock is false: the files, and the pauses between two tries, are real.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const lock = join(folder, 'register.ndjson.lock');
      const tried = () => new Promise((resolve) => setTimeout(resolve, 150));
      const heldFor = async (holder: string, seconds: number) => {
        await writeFile(lock, holder);
        await tried();
        vi.setSystemTime(Date.now() + seconds * 1000);
        await tried();
      };
      const register = openFileRegister(folder);

      await writeFile(lock, '1001 a');
      const behindOthers = append(register, run('run_0'));
      await heldFor('1001 a', 9);
      await heldFor('1002 b', 9);
      await rm(lock);
      expect(await behindOthers).toMatchObject({ sequence: 0 });

      await writeFile(lock, '1003 c');
      const behindOne = expect(append(register, run('run_1'))).rejects.toThrow(/process 1003 has held .* for 10 seconds/);
      await heldFor('1003 c', 11);
      await behindOne;
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses another organisation', async () => {
    const register = openFileRegister(folder);
    await append(register, run('run_0'));
    await expect(register.read(OTHER)).rejects.toThrow(/belongs to org_sextant/);
    await expect(append(register, { ...run('run_1'), organizationId: OTHER })).rejects.toThrow(/belongs to/);
    expect(await register.read(ORG)).toHaveLength(1);
  });

  it('says which line is damaged and never writes after it', async () => {
    const register = openFileRegister(folder);
    await append(register, run('run_0'));
    await appendFile(join(folder, 'register.ndjson'), '{"sequence":1,"ki');
    await expect(register.read(ORG)).rejects.toThrow(/line 2 .* cut short/);
    await expect(append(register, run('run_1'))).rejects.toThrow(RegisterDamaged);
  });

  it('reports an altered line through verification, and does not repair it', async () => {
    const register = openFileRegister(folder);
    await append(register, run('run_0', { bytes: 842_000 }));
    await append(register, run('run_1', { bytes: 842_000 }));
    const path = join(folder, 'register.ndjson');
    const text = await readFile(path, 'utf8');
    await writeFile(path, text.replace('842000', '612000'));
    expect(await verify(register, ORG)).toMatchObject({
      status: 'broken',
      failures: [{ sequence: 0, reason: 'payload-hash-mismatch' }],
    });
  });
});

describe('captures', () => {
  it('names a capture by its content, whatever the order of its keys', async () => {
    const register = openFileRegister(folder);
    const digest = await register.putCapture({ b: 2, a: 1 });
    expect(await register.putCapture({ a: 1, b: 2 })).toBe(digest);
    expect(await readdir(join(folder, 'captures'))).toEqual([`${digest}.json`]);
    expect(await register.getCapture(digest)).toEqual({ a: 1, b: 2 });
  });

  it('refuses a capture that is not what its name says', async () => {
    const register = openFileRegister(folder);
    const digest = await register.putCapture({ bytes: 842_000 });
    await writeFile(join(folder, 'captures', `${digest}.json`), '{"bytes":612000}');
    await expect(register.getCapture(digest)).rejects.toThrow(RegisterDamaged);
  });

  it('says when a capture is not there, and never leaves the folder', async () => {
    const register = openFileRegister(folder);
    expect(await register.getCapture('0'.repeat(64))).toBeUndefined();
    await expect(register.getCapture('../register')).rejects.toThrow();
  });
});

describe('sha256', () => {
  it('agrees with node on text and on bytes', () => {
    for (const text of ['', 'abc', 'Métropole de Sèvre-et-Loire', '\u{1F33F}'.repeat(5_000)]) {
      const expected = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(sha256(text)).toBe(expected);
      expect(sha256(new TextEncoder().encode(text))).toBe(expected);
    }
  });
});
