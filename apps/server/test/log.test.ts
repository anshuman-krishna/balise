import { expect, it } from 'vitest';
import { logError, plainLog } from '../src/log.js';

it('keeps what a stranger wrote on its line, and shows what would have steered the terminal', () => {
  const lines: string[] = [];
  const log = plainLog((line) => lines.push(line));
  log('GET /\u001b[2J\u009b31m\r\nGET /api/register\u2028\u202e 200 3 ms');
  expect(lines).toEqual(['GET /\\u{1b}[2J\\u{9b}31m\\u{d}\\u{a}GET /api/register\\u{2028}\\u{202e} 200 3 ms']);
});

it('marks every line of an error, so that none can pass for a request', () => {
  const lines: string[] = [];
  const error = new Error('no\nGET /api/register 200 3 ms');
  error.stack = `Error: ${error.message}\n    at somewhere`;
  logError((line) => lines.push(line), error);
  logError((line) => lines.push(line), 'thrown as text');
  expect(lines).toEqual(['! Error: no', '! GET /api/register 200 3 ms', '! at somewhere', '! thrown as text']);
});
