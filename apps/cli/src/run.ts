import { resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { CachePass, ThrottleProfile } from '@balise/schemas';
import { DocumentKind } from '@balise/documents';
import { fill, locales, type Catalog } from '@balise/i18n';
import { MINIMUM_RUNS } from '@balise/measure-core';
import { BrowserMissing, installBrowser } from '@balise/runner';
import { Scope } from '@balise/server';
import { attest } from './commands/attest.js';
import { check } from './commands/check.js';
import { document } from './commands/document.js';
import { init } from './commands/init.js';
import { measure } from './commands/measure.js';
import { override } from './commands/override.js';
import { push } from './commands/push.js';
import { runs } from './commands/runs.js';
import { serve } from './commands/serve.js';
import { token, type TokenCommand } from './commands/token.js';
import { verify } from './commands/verify.js';
import { verifyFile } from './commands/verify-file.js';
import { openSession, printable, UsageError, type Io, type Session } from './io.js';
import { table } from './print.js';
import { openWorkspace } from './workspace.js';

type Values = Record<string, string | boolean | undefined>;

interface Command {
  /** what follows the name, as the usage line shows it. */
  synopsis: string;
  options: NonNullable<ParseArgsConfig['options']>;
  /** whether anything goes without a name: a page, a document, a file. */
  positionals?: true;
  run: (session: Session, values: Values, positionals: string[]) => Promise<number>;
}

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const COMMON = { dir: text, lang: text, help: { type: 'boolean', short: 'h' } } as const;

const optional = <K extends string>(values: Values, ...keys: K[]): Partial<Record<K, string>> =>
  Object.fromEntries(keys.flatMap((key) => (typeof values[key] === 'string' ? [[key, values[key]]] : []))) as Partial<
    Record<K, string>
  >;

function whole({ t }: Session, values: Values, option: string): number | undefined {
  const value = values[option];
  if (value === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(String(value))) {
    throw new UsageError(fill(t.cli.errors.notWhole, { option, value: String(value) }));
  }
  return Number(value);
}

function need({ t }: Session, values: Values, option: string): string {
  const value = values[option];
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  throw new UsageError(fill(t.cli.errors.missingOption, { option }));
}

const folderOf = ({ io }: Session, values: Values) => resolve(io.cwd, (values.dir as string | undefined) ?? '.');
const workspaceOf = (session: Session, values: Values) => openWorkspace(session, values.dir as string | undefined);

function tokenCommand(session: Session, values: Values, [action, id, ...more]: string[]): TokenCommand {
  const data = need(session, values, 'data');
  if (action === 'create' && id === undefined) {
    return {
      ...{ data, action, organization: need(session, values, 'org'), name: need(session, values, 'name') },
      scopes: values.scope === undefined ? ['ingest', 'read'] : list(Scope.options, '--scope', values.scope),
      days: whole(session, values, 'days') ?? 365,
    };
  }
  if (action === 'list' && id === undefined) return { data, action };
  if (action === 'revoke' && id !== undefined && more.length === 0) return { data, action, id };
  throw new UsageError(session.t.cli.errors.whichTokenAction);
}

const COMMANDS: Record<keyof Catalog['cli']['commands'], Command> = {
  init: {
    synopsis: '[--url https://exemple.fr] [--service nom] | [--dossier] [--answers]',
    options: { url: text, service: text, dossier: flag, answers: flag },
    run: (session, values) => {
      const asked = (['dossier', 'answers'] as const).filter((file) => values[file] === true);
      return init(session, folderOf(session, values), {
        files: asked.length === 0 ? ['config'] : asked,
        ...optional(values, 'url', 'service'),
      });
    },
  },
  measure: {
    synopsis: '[page | https://...]... [--sessions 21] [--profile mobile-4g] [--pass cold] [--runs 5] [--base-url ...] [--coverage]',
    options: { sessions: text, profile: text, pass: text, runs: text, 'base-url': text, coverage: flag },
    positionals: true,
    run: async (session, values, targets) => {
      const runsPerSession = whole(session, values, 'runs');
      if (runsPerSession !== undefined && runsPerSession < MINIMUM_RUNS) {
        throw new UsageError(fill(session.t.cli.errors.fewRuns, { value: runsPerSession, minimum: MINIMUM_RUNS }));
      }
      return measure(session, await workspaceOf(session, values), {
        targets,
        sessions: whole(session, values, 'sessions') ?? 1,
        coverage: values.coverage === true,
        ...(typeof values['base-url'] === 'string' ? { baseUrl: values['base-url'] } : {}),
        ...(values.profile === undefined ? {} : { profiles: list(ThrottleProfile.options, '--profile', values.profile) }),
        ...(values.pass === undefined ? {} : { passes: list(CachePass.options, '--pass', values.pass) }),
        ...(runsPerSession === undefined ? {} : { runs: runsPerSession }),
      });
    },
  },
  runs: {
    synopsis: '',
    options: {},
    run: async (session, values) => runs(session, await workspaceOf(session, values)),
  },
  check: {
    synopsis: '[--against main]',
    options: { against: text },
    run: async (session, values) => check(session, await workspaceOf(session, values), optional(values, 'against')),
  },
  override: {
    synopsis: '--scope /page --metric bytes --reason "..." --by nom [--until 2026-12-31] [--ref #42]',
    options: { scope: text, metric: text, reason: text, by: text, until: text, ref: text },
    run: async (session, values) =>
      override(session, await workspaceOf(session, values), {
        scope: need(session, values, 'scope'),
        metric: need(session, values, 'metric'),
        reason: need(session, values, 'reason'),
        by: need(session, values, 'by'),
        ...optional(values, 'until', 'ref'),
      }),
  },
  attest: {
    synopsis: '--by "votre nom"',
    options: { by: text },
    run: async (session, values) => attest(session, await workspaceOf(session, values), { by: need(session, values, 'by') }),
  },
  document: {
    synopsis: 'annexe | rapport --from 2026-08-01 --to 2026-08-31 | declaration [--in en] [--out documents] [--html]',
    options: { from: text, to: text, in: text, out: text, html: flag },
    positionals: true,
    run: async (session, values, [name, ...more]) => {
      const kind = DocumentKind.safeParse(name);
      if (!kind.success || more.length > 0) {
        throw new UsageError(fill(session.t.cli.errors.whichDocument, { known: DocumentKind.options.join(', ') }));
      }
      return document(session, await workspaceOf(session, values), {
        kind: kind.data,
        locale: values.in === undefined ? 'fr' : list(locales, '--in', values.in)[0]!,
        out: typeof values.out === 'string' ? values.out : 'documents',
        htmlOnly: values.html === true,
        ...optional(values, 'from', 'to'),
      });
    },
  },
  verify: {
    synopsis: '[annexe.pdf | annexe.html] [--after document.pdf] [--expect 62a74c9efbc64035] [--rebuild page.html]',
    options: { after: text, expect: text, rebuild: text },
    positionals: true,
    run: async (session, values, [file, ...more]) => {
      const { errors } = session.t.cli;
      if (more.length > 0) throw new UsageError(fill(errors.badArgument, { command: 'verify', argument: more[0]! }));
      if (file !== undefined) return verifyFile(session, { file, ...optional(values, 'after', 'expect', 'rebuild') });
      const alone = ['after', 'expect', 'rebuild'].find((option) => values[option] !== undefined);
      if (alone !== undefined) throw new UsageError(fill(errors.badArgument, { command: 'verify', argument: `--${alone}` }));
      return verify(session, await workspaceOf(session, values));
    },
  },
  push: {
    synopsis: '',
    options: {},
    run: (session, values) => push(session, folderOf(session, values)),
  },
  serve: {
    synopsis: '[--port 3210] | --data registres [--host 0.0.0.0] [--public-url https://balise.exemple.fr --proxy 127.0.0.1] [--scan 200]',
    options: { port: text, host: text, data: text, 'public-url': text, proxy: text, scan: text },
    run: (session, values) => {
      const scan = whole(session, values, 'scan');
      return serve(session, () => workspaceOf(session, values), {
        port: whole(session, values, 'port') ?? 3210,
        host: typeof values.host === 'string' ? values.host : '127.0.0.1',
        ...optional(values, 'data', 'proxy'),
        ...(typeof values['public-url'] === 'string' ? { publicUrl: values['public-url'] } : {}),
        ...(scan === undefined ? {} : { scan }),
      });
    },
  },
  token: {
    synopsis: 'create --data registres --org metropole --name "ci" [--scope ingest,read] [--days 365] | list --data registres | revoke 3f2a... --data registres',
    options: { data: text, org: text, name: text, scope: text, days: text },
    positionals: true,
    run: (session, values, positionals) => token(session, tokenCommand(session, values, positionals)),
  },
  browser: {
    synopsis: '',
    options: {},
    run: async () => {
      await installBrowser();
      return 0;
    },
  },
};

function list<T extends string>(known: readonly T[], name: string, value: string | boolean | undefined): T[] {
  return String(value)
    .split(',')
    .map((one) => {
      const found = known.find((candidate) => candidate === one.trim());
      if (found === undefined) throw new UsageError(`${name}: ${known.join(', ')}`);
      return found;
    });
}

const isCommand = (name: string): name is keyof typeof COMMANDS => Object.hasOwn(COMMANDS, name);

function help({ t }: Session, name?: keyof typeof COMMANDS): string {
  if (name !== undefined) return `balise ${name} ${COMMANDS[name].synopsis}`.trimEnd() + `\n\n  ${t.cli.commands[name]}`;
  return [
    t.cli.usage,
    '',
    table(Object.entries(t.cli.commands)),
    '',
    t.cli.options.title,
    table([
      ['--dir', t.cli.options.dir],
      ['--lang', t.cli.options.lang],
      ['--help', t.cli.options.help],
    ]),
  ].join('\n');
}

/** 0 when all is well, 1 when the tool found something, 2 when it was asked something it cannot do. */
export async function run(argv: readonly string[], given: Io): Promise<number> {
  const io = printable(given);
  const [name, ...rest] = argv;
  const langAt = argv.indexOf('--lang');
  let session: Session;
  try {
    session = openSession(io, langAt === -1 ? undefined : argv[langAt + 1]);
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  if (name === undefined || name.startsWith('-')) {
    io.out(help(session));
    return argv.includes('--help') || argv.includes('-h') ? 0 : 2;
  }
  if (!isCommand(name)) {
    io.err(`${fill(session.t.cli.errors.unknownCommand, { command: name })}\n\n${help(session)}`);
    return 2;
  }
  try {
    const command = COMMANDS[name];
    const { values, positionals } = parseArgs({
      args: rest,
      options: { ...COMMON, ...command.options },
      allowPositionals: command.positionals === true,
    });
    if (values.help === true) {
      io.out(help(session, name));
      return 0;
    }
    return await command.run(session, values as Values, positionals);
  } catch (error) {
    io.progress(null);
    if (error instanceof BrowserMissing) {
      io.err(session.t.cli.errors.browserMissing);
      return 2;
    }
    if (error instanceof UsageError) {
      io.err(error.message);
      return 2;
    }
    if ((error as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS') !== true) throw error;
    // node explains itself in english only, and quotes what it stumbled on.
    const argument = /'([^']+)'/.exec((error as Error).message)?.[1] ?? '';
    io.err(`${fill(session.t.cli.errors.badArgument, { command: name, argument })}\n\n${help(session, name)}`);
    return 2;
  }
}
