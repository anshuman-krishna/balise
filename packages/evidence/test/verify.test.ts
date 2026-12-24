import { describe, expect, it } from 'vitest';
import type { LedgerEntry, RawCapture } from '@balise/schemas';
import { append, createMemoryStore } from '@balise/ledger';
import { verifyRegister } from '../src/index.js';
import { around, ORG, scenarioOf, TestRegister } from './build.js';

const ACTE = scenarioOf('acte-naissance');

async function two(): Promise<{ register: TestRegister; entries: LedgerEntry[] }> {
  const register = new TestRegister();
  await register.measured(ACTE, around(842_000));
  await register.measured(ACTE, around(843_000));
  return { register, entries: structuredClone(await register.entries()) as LedgerEntry[] };
}

const from = (register: TestRegister) => (digest: string) => register.captures.get(digest);

/** changes one recorded value, the way someone with a text editor would. */
function alterValue(entry: LedgerEntry, run: number, value: number): void {
  (entry.payload as { runs: { values: { value: number }[] }[] }).runs[run]!.values[0]!.value = value;
}

describe('verifyRegister', () => {
  it('finds nothing wrong with a register nobody touched', async () => {
    const { register, entries } = await two();
    expect(await verifyRegister(entries, from(register))).toEqual({
      entries: 2,
      sealed: 0,
      captures: 10,
      metrics: 60,
      head: entries[1]!.entryHash,
      findings: [],
    });
  });

  it('catches an altered value twice: against its hash and against its capture', async () => {
    const { register, entries } = await two();
    alterValue(entries[0]!, 2, 612_000);
    const { findings } = await verifyRegister(entries, from(register));
    expect(findings).toEqual([
      { check: 'chain', sequence: 0, reason: 'payload-hash-mismatch' },
      { check: 'metric', sequence: 0, run: 3, metricId: 'transferred_bytes', recorded: 612_000, recomputed: 841_000 },
    ]);
  });

  it('names a session whose run lost a metric, instead of failing on it later', async () => {
    const { register, entries } = await two();
    (entries[1]!.payload as { runs: { values: unknown[] }[] }).runs[0]!.values.pop();
    const { findings } = await verifyRegister(entries, from(register));
    expect(findings).toContainEqual({
      check: 'unreadable',
      sequence: 1,
      kind: 'run',
      detail: 'runs.0.values: a run holds each metric once',
    });
  });

  it('catches a chain rewritten around an altered value, through the captures', async () => {
    const { register, entries } = await two();
    alterValue(entries[0]!, 2, 612_000);
    const forged = createMemoryStore();
    for (const { kind, refId, payload } of entries) {
      await append(forged, { organizationId: ORG, kind, refId, payload });
    }
    const { findings } = await verifyRegister(await forged.read(ORG), from(register));
    expect(findings).toMatchObject([{ check: 'metric', sequence: 0, run: 3 }]);
  });

  it('catches an altered capture, a missing one and one that is not a capture', async () => {
    const { register, entries } = await two();
    const digests = (entries[0]!.payload as { runs: { capture: string }[] }).runs.map((run) => run.capture);
    const altered: RawCapture = { ...register.captures.get(digests[0]!)!, requestCount: 3 };
    register.captures.set(digests[0]!, altered);
    register.captures.delete(digests[1]!);
    register.captures.set(digests[2]!, { requestCount: 3 } as RawCapture);
    const { findings } = await verifyRegister(entries, from(register));
    // the second session shares captures with the first, so it reports them as well.
    const first = findings.filter((finding) => finding.sequence === 0);
    expect(first.map((finding) => finding.check)).toEqual(['capture-altered', 'capture-missing', 'capture-altered']);
  });

  it('counts every entry that came without its content, the withdrawn ones too', async () => {
    const { register, entries } = await two();
    await register.measured(ACTE, around(842_000), {
      supersedes: { entryHash: entries[0]!.entryHash, reason: 'the page was being repaired' },
    });
    const sealed = (await register.entries()).map(({ payload: _withheld, ...entry }) => entry);
    expect(await verifyRegister(sealed, from(register))).toMatchObject({ entries: 3, sealed: 3, findings: [] });
  });

  it('does not report captures the reader said are not there, and still checks the links', async () => {
    const { entries } = await two();
    const nothing = () => undefined;
    expect((await verifyRegister(entries, nothing, () => false)).findings).toEqual([]);
    entries.shift();
    entries[0]!.prevHash = 'f'.repeat(64);
    expect((await verifyRegister(entries, nothing, () => false)).findings).toEqual([
      { check: 'chain', sequence: 1, reason: 'entry-hash-mismatch' },
    ]);
  });
});
