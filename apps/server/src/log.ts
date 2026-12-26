export type Log = (line: string) => void;

/**
 * a path somebody asked for, a host a page named, the message of an error: a
 * stranger can choose what ends up in the log. here it stays on its line, and
 * tells the terminal that shows it nothing.
 */
export const plainLog =
  (write: Log): Log =>
  (text) =>
    write(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`));

/** each line marked, so that none of them can pass for one about a request. */
export function logError(log: Log, error: unknown): void {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  for (const line of text.split('\n')) log(`! ${line.trim()}`);
}
