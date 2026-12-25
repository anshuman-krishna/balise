import { isAlias, isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, type ErrorCode } from 'yaml';
import { z } from 'zod';
import { catalogs, fill, type Catalog, type Locale } from '@balise/i18n';

// balise.yml, dossier.yml and reponses.yml are written by hand, so what is
// wrong with one is said in the reader's language, with its line.
// every value is text until a field says how it reads: a clause numbered 12.30
// is not the number 12.3.

type Path = readonly PropertyKey[];
type Values = Record<string, string | number>;
type Syntax = keyof Catalog['files']['syntax'];
type Rule = keyof Catalog['files']['rules'];

export interface FileIssue {
  line: number;
  message: string;
}

export type Filled<T> =
  | {
      status: 'ok';
      value: T;
      /** the line of a key, or of the closest thing around it that was written down. */
      lineOf: (path: Path) => number;
    }
  | { status: 'invalid'; issues: FileIssue[] };

/** what a schema says of a value that has the right shape and still will not do. */
export const rule = (name: Rule, values: Values = {}) => ({ params: { rule: name, values } });

/** the same, from inside a transform. */
export function refuse(context: z.RefinementCtx, name: Rule, values?: Values, path: PropertyKey[] = []): never {
  context.addIssue({ code: 'custom', path, ...rule(name, values) });
  return z.NEVER;
}

export const text = z.string().trim().min(1);
export const day = z.iso.date();
export const flag = z.enum(['true', 'false']).transform((written) => written === 'true');
export const version = z.literal('1').transform(() => 1 as const);

const SYNTAX: Partial<Record<ErrorCode, Syntax>> = {
  TAB_AS_INDENT: 'tabs',
  MULTIPLE_DOCS: 'documents',
  DUPLICATE_KEY: 'twice',
  BLOCK_AS_IMPLICIT_KEY: 'colon',
  MULTILINE_IMPLICIT_KEY: 'colon',
  MISSING_CHAR: 'missing',
  BAD_INDENT: 'indent',
  BAD_SCALAR_START: 'quotes',
  UNEXPECTED_TOKEN: 'trailing',
};

/** none of these files nests further than five levels. */
const DEEPEST = 8;

class Unreadable extends Error {
  readonly line: number;
  readonly problem: Syntax;
  readonly near: string;

  constructor(line: number, problem: Syntax, near = '') {
    super(problem);
    this.line = line;
    this.problem = problem;
    this.near = near;
  }
}

type Written = string | Written[] | { [key: string]: Written };

/** the file as it was written, and the line of each key in it. */
function readText(source: string): { written: Written; lines: ReadonlyMap<string, number> } {
  const counter = new LineCounter();
  const document = parseDocument(source, { schema: 'failsafe', lineCounter: counter, prettyErrors: false });
  const lineAt = (offset = 0) => Math.max(1, counter.linePos(offset).line);
  const [error] = document.errors;
  if (error !== undefined) {
    const [offset] = error.pos;
    throw new Unreadable(lineAt(offset), SYNTAX[error.code] ?? 'other', /^[^\s:]*/.exec(source.slice(offset, offset + 80))![0]);
  }

  const lines = new Map<string, number>();
  const read = (node: unknown, path: Path): Written => {
    if (isAlias(node)) throw new Unreadable(lineAt(node.range?.[0]), 'anchors');
    if (!isMap(node) && !isSeq(node) && !isScalar(node)) return '';
    const line = lineAt(node.range?.[0]);
    if (path.length > DEEPEST) throw new Unreadable(line, 'other');
    if (node.anchor !== undefined) throw new Unreadable(line, 'anchors');
    if (node.tag !== undefined) throw new Unreadable(line, 'tags');
    if (isScalar(node)) {
      const nothing = node.type === 'PLAIN' && ['~', 'null'].includes(String(node.value));
      return nothing ? '' : String(node.value);
    }
    if (isSeq(node)) {
      return node.items.map((item, index) => {
        lines.set([...path, index].join('.'), isNode(item) ? lineAt(item.range?.[0]) : line);
        return read(item, [...path, index]);
      });
    }
    return Object.fromEntries(
      node.items.map(({ key, value }) => {
        const at = isScalar(key) ? lineAt(key.range?.[0]) : line;
        const name = isScalar(key) ? String(key.value) : '';
        // the keys of these files are plain words. this also keeps out <<, and __proto__.
        if (!/^[a-z0-9][\w.-]*$/i.test(name)) throw new Unreadable(at, 'key');
        lines.set([...path, name].join('.'), at);
        return [name, read(value, [...path, name])];
      }),
    );
  };
  return { written: read(document.contents, []), lines };
}

/** reads one of these files, or says everything that is wrong with it. `nameOf` names a key where its path is not name enough. */
export function readFilled<T>(
  source: string,
  file: string,
  schema: z.ZodType<T>,
  locale: Locale,
  nameOf: (path: readonly string[]) => string | undefined = () => undefined,
): Filled<T> {
  const { syntax, shape, rules } = catalogs[locale].files;
  let written: Written;
  let lines: ReadonlyMap<string, number>;
  try {
    ({ written, lines } = readText(source));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return { status: 'invalid', issues: [{ line: error.line, message: fill(syntax[error.problem], { near: error.near }) }] };
  }
  const lineOf = (path: Path): number => {
    for (let length = path.length; length > 0; length -= 1) {
      const line = lines.get(path.slice(0, length).join('.'));
      if (line !== undefined) return line;
    }
    return 1;
  };

  const words = (issue: z.core.$ZodRawIssue): string => {
    // an item of a list goes without its number: the message has its line.
    const path = (issue.path ?? []).filter((part) => typeof part === 'string');
    const name = nameOf(path) ?? (path.length === 0 ? file : `\`${path.join('.')}\``);
    const { input } = issue;
    if (issue.code === 'custom') {
      const { params } = issue as unknown as ReturnType<typeof rule>;
      return fill(rules[params.rule], { name, value: String(input), ...params.values });
    }
    if (issue.code === 'unrecognized_keys') {
      const { shape: known } = (issue.inst as z.core.$ZodObject)._zod.def;
      const keys = issue.keys.map((key) => `\`${key}\``).join(', ');
      return fill(shape.unknown, { name, keys, known: Object.keys(known).join(', ') });
    }
    if (issue.code === 'invalid_key') return issue.issues[0]!.message;
    if (input === undefined) return fill(shape.missing, { name });
    if (issue.code === 'too_small' || input === '') return fill(shape.empty, { name });
    if (issue.code === 'invalid_type' && issue.expected === 'array') return fill(shape.list, { name });
    if (issue.code === 'invalid_type' && issue.expected !== 'string') return fill(shape.mapping, { name });
    if (typeof input !== 'string') return fill(shape.text, { name });
    if (issue.code === 'invalid_value') return fill(shape.choice, { name, value: input, known: issue.values.join(', ') });
    if (issue.code === 'invalid_format') {
      return fill(issue.format === 'date' ? shape.date : shape.address, { name, value: input });
    }
    throw new Error(`nothing is written down for the refusal ${issue.code}`);
  };
  const parsed = schema.safeParse(written, { error: words });
  if (parsed.success) return { status: 'ok', value: parsed.data, lineOf };
  return {
    status: 'invalid',
    issues: parsed.error.issues
      .map((issue) => ({
        line: lineOf(issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys[0]!] : issue.path),
        message: issue.message,
      }))
      .sort((a, b) => a.line - b.line),
  };
}
