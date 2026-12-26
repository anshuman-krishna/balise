import { chromium, type Browser } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import { failureMessage, measure } from '../src/measure.js';
import { browserInstalled } from './browser.js';

describe('failureMessage', () => {
  it('keeps the reason and drops what an address carried', () => {
    const error = new Error(
      'page.goto: net::ERR_CONNECTION_REFUSED at https://jeanne:pw@exemple.fr/a?session=s3cr3t\nCall log:\n  - navigating to "https://exemple.fr/a?session=s3cr3t"',
    );
    expect(failureMessage(error)).toBe('page.goto: net::ERR_CONNECTION_REFUSED at https://exemple.fr/a?');
  });
});

it('begins no run once it was told to stop, however long the browser takes to close', async () => {
  const newContext = vi.fn(() => Promise.reject(new Error('the first run failed')));
  const launch = vi.spyOn(chromium, 'launch').mockResolvedValue({ newContext, version: () => '141.0.7390.37', close: async () => {} } as unknown as Browser);
  const stop = new AbortController();
  const { failures } = await measure({
    ...{ url: 'https://site.example/', profile: 'desktop-fibre', pass: 'cold', runs: 3 },
    ...{ signal: stop.signal, onRun: () => stop.abort(new Error('enough')) },
  });
  launch.mockRestore();
  expect(failures.map(({ message }) => message)).toEqual(['the first run failed', 'enough', 'enough']);
  expect(newContext).toHaveBeenCalledOnce();
});

describe.skipIf(!(await browserInstalled()))('measure', () => {
  it('reports every failed run and makes nothing up when nothing answers', async () => {
    const measurement = await measure({
      // the discard port. nothing listens there.
      url: 'http://127.0.0.1:9/?jeton=s3cr3t',
      profile: 'desktop-fibre',
      pass: 'cold',
      runs: 3,
    });
    expect(measurement.runs).toEqual([]);
    expect(measurement.failures.map((failure) => failure.run)).toEqual([1, 2, 3]);
    expect(JSON.stringify(measurement)).not.toContain('s3cr3t');
  });

  it('refuses fewer runs than a median needs', async () => {
    await expect(measure({ url: 'http://127.0.0.1:9/', profile: 'desktop-fibre', pass: 'cold', runs: 2 })).rejects.toThrow(
      /at least 3/,
    );
  });
});
