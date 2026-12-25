import type { z } from 'zod';
import * as wording from 'zod/locales';
import { parseYaml } from '@balise/budgets';
import { catalogs, fill, type Locale } from '@balise/i18n';

// dossier.yml and reponses.yml are written by hand, so what is wrong with them
// is said in the reader's language, all at once, each with its line.

export interface FileIssue {
  line: number;
  message: string;
}

export type Filled<T> =
  | { status: 'ok'; value: T; lineOf: (path: readonly PropertyKey[]) => number }
  | { status: 'invalid'; issues: FileIssue[] };

const has = (value: unknown, path: readonly PropertyKey[]): boolean =>
  path.reduce((at: unknown, key) => (at as Record<PropertyKey, unknown> | null | undefined)?.[key], value) !== undefined;

/** `explain` words the rules of a schema that are more than a shape. */
export function readFilled<T>(
  source: string,
  file: string,
  schema: z.ZodType<T>,
  locale: Locale,
  explain: (path: readonly PropertyKey[]) => string = () => '',
): Filled<T> {
  const yaml = parseYaml(source);
  if (yaml.status === 'invalid') return yaml;
  const rules = catalogs[locale].documents.files;
  /** the line of a key, or of the closest thing around it that has one. */
  const lineOf = (path: readonly PropertyKey[]): number => {
    for (let length = path.length; length > 0; length -= 1) {
      const line = yaml.lines.get(path.slice(0, length).join('.'));
      if (line !== undefined) return line;
    }
    return 1;
  };
  const parsed = schema.safeParse(yaml.value, { error: wording[locale]().localeError });
  if (parsed.success) return { status: 'ok', value: parsed.data, lineOf };
  return {
    status: 'invalid',
    issues: parsed.error.issues.map((issue) => {
      const path = issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys[0]!] : issue.path;
      const name = path.map(String).join('.') || file;
      if (issue.code === 'custom') return { line: lineOf(path), message: explain(path) };
      const form = has(yaml.value, path) ? rules.issue : rules.missing;
      return { line: lineOf(path), message: fill(form, { name, message: issue.message }) };
    }),
  };
}
