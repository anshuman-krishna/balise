import { describe, expect, it } from 'vitest';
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

describe.skipIf(!(await browserInstalled()))('measure', { timeout: 60_000 }, () => {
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
