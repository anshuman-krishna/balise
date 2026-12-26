import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { OrganizationId } from '@balise/schemas';
import { openTokens, singleToken } from '../src/tokens.js';

const SEXTANT = 'atelier-sextant' as OrganizationId;

let folder: string;
let path: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-tokens-'));
  path = join(folder, 'tokens.json');
});
afterEach(() => rm(folder, { recursive: true, force: true }));

it('knows a token again without ever writing it down', async () => {
  const tokens = openTokens(path);
  const { token, issued } = await tokens.create({ organization: SEXTANT, scopes: ['ingest'], name: 'ci', days: 90 });
  const file = await readFile(path, 'utf8');
  const secret = token.split('_').slice(2).join('_');
  expect(secret).toHaveLength(43);
  expect(file).not.toContain(secret);
  expect(await tokens.list()).toEqual([issued]);
  expect(await tokens.holderOf(token)).toEqual({ tokenId: issued.id, organization: SEXTANT, scopes: ['ingest'] });
  if (process.platform !== 'win32') expect((await stat(path)).mode & 0o077).toBe(0);
});

it('takes no other token for it, not even one with its name', async () => {
  const tokens = openTokens(path);
  const { token } = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'one', days: 90 });
  const { token: other } = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'two', days: 90 });
  const id = token.split('_')[1];
  const wrong = [`balise_${id}_${other.split('_').slice(2).join('_')}`, token.slice(0, -1), `${token}A`, ` ${token}`, id!, ''];
  for (const offered of wrong) expect(await tokens.holderOf(offered)).toBeNull();
});

it('forgets a token when its time is up, or when it is withdrawn', async () => {
  let now = new Date('2026-09-01T00:00:00.000Z');
  const tokens = openTokens(path, () => now);
  const short = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'short', days: 1 });
  const long = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'long', days: 30 });
  now = new Date('2026-09-02T00:00:00.000Z');
  expect(await tokens.holderOf(short.token)).toBeNull();
  expect(await tokens.isLive(short.issued.id)).toBe(false);
  expect(await tokens.holderOf(long.token)).not.toBeNull();
  expect(await tokens.revoke(long.issued.id)).toBe(true);
  expect(await tokens.holderOf(long.token)).toBeNull();
  expect(await tokens.isLive(long.issued.id)).toBe(false);
  expect(await tokens.revoke('0'.repeat(12))).toBe(false);
});

it('loses no change to another one made at the same time', async () => {
  const tokens = openTokens(path);
  const { issued } = await tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'old', days: 30 });
  const results = await Promise.allSettled([
    tokens.revoke(issued.id),
    tokens.create({ organization: SEXTANT, scopes: ['read'], name: 'new', days: 30 }),
  ]);
  const done = results.filter(({ status }) => status === 'fulfilled').length;
  const kept = await tokens.list();
  // each either happened, or said that it did not.
  expect(kept.filter(({ revokedAt }) => revokedAt !== undefined).length + kept.length - 1).toBe(done);
  for (const result of results) if (result.status === 'rejected') expect(String(result.reason)).toContain('someone else is changing the tokens');
});

it('is for an organisation whose name can be a folder, and for no other', async () => {
  const tokens = openTokens(path);
  for (const organization of ['../ailleurs', 'a/b', '.', 'Sextant', 'nom avec espaces', '-x', '', 'a'.repeat(64)]) {
    const asked = tokens.create({ organization: organization as OrganizationId, scopes: ['read'], name: 'x', days: 1 });
    await expect(asked, organization).rejects.toThrow();
  }
  expect(await tokens.list()).toEqual([]);
});

it('refuses a file it does not understand rather than letting nobody in, or everybody', async () => {
  await writeFile(path, '[{"id":"abc"}]');
  await expect(openTokens(path).holderOf(`balise_${'0'.repeat(12)}_${'A'.repeat(43)}`)).rejects.toThrow();
});

it('gives whoever starts it on their own machine one token, for reading', async () => {
  const single = singleToken(SEXTANT);
  const holder = await single.holderOf(single.token);
  expect(holder).toMatchObject({ organization: SEXTANT, scopes: ['read'] });
  expect(await single.isLive(holder!.tokenId)).toBe(true);
  expect(await single.holderOf(singleToken(SEXTANT).token)).toBeNull();
});
