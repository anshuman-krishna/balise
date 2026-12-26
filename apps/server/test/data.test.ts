import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { OrganizationId } from '@balise/schemas';
import { openData } from '../src/data.js';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'balise-data-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

it('keeps each organisation in a folder of its own, and opens none that is not one', async () => {
  const { holdingOf } = await openData(join(folder, 'data'));
  const [one, other] = ['atelier-sextant', 'atelier-boussole'].map((name) => holdingOf(name as OrganizationId));
  expect(one!.folder).toBe(join(folder, 'data', 'registers', 'atelier-sextant'));
  expect(other!.folder).not.toBe(one!.folder);
  expect(holdingOf('atelier-sextant' as OrganizationId).register).toBe(one!.register);
  for (const name of ['..', '../atelier-sextant', 'atelier-sextant/..', '', 'C:']) {
    expect(() => holdingOf(name as OrganizationId), name).toThrow();
  }
});

it('is for the account it runs under', async () => {
  await openData(join(folder, 'data'));
  expect(await readdir(join(folder, 'data'))).toEqual(['registers']);
  if (process.platform !== 'win32') expect((await stat(join(folder, 'data'))).mode & 0o077).toBe(0);
});
