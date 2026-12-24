import { resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { CachePass, ThrottleProfile } from '@balise/schemas';
import { fill, type Catalog } from '@balise/i18n';
import { MINIMUM_RUNS } from '@balise/measure-core';
import { BrowserMissing, installBrowser } from '@balise/runner';
import { check } from './commands/check.js';
import { init } from './commands/init.js';
import { measure } from './commands/measure.js';
import { override } from './commands/override.js';
import { runs } from './commands/runs.js';
import { verify } from './commands/verify.js';
import { openSession, UsageError, type Io, type Session } from './io.js';
import { table } from './print.js';
import { openWorkspace } from './workspace.js';

type Values = Record<string, string | boolean | undefined>;

interface Command {
  /** what follows the name, as the usage line shows it. */
  synopsis: string;
  options: NonNullable<ParseArgsConfig['options']>;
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

const workspaceOf = (session: Session, values: Values) => openWorkspace(session, values.dir as string | undefined);

const COMMANDS: Record<keyof Catalog['cli']['commands'], Command> = {
  init: {
    synopsis: '[--url https://exemple.fr] [--service nom]',
    options: { url: text, service: text },
    run: (session, values) =>
      init(session, resolve(session.io.cwd, (values.dir as string | undefined) ?? '.'), optional(values, 'url', 'service')),
  },
  measure: {
    synopsis: '[page | https://...]... [--sessions 21] [--profile mobile-4g] [--pass cold] [--runs 5] [--base-url ...] [--coverage]',
    options: { sessions: text, profile: text, pass: text, runs: text, 'base-url': text, coverage: flag },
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
    run: async (session, values) => {
      const need = (key: string) => {
        const value = values[key];
        if (typeof value === 'string' && value.trim() !== '') return value;
        throw new UsageError(fill(session.t.cli.errors.missingOption, { option: key }));
      };
      return override(session, await workspaceOf(session, values), {
        scope: need('scope'),
        metric: need('metric'),
        reason: need('reason'),
        by: need('by'),
        ...optional(values, 'until', 'ref'),
      });
    },
  },
  verify: {
    synopsis: '',
    options: {},
    run: async (session, values) => verify(session, await workspaceOf(session, values)),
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
export async function run(argv: readonly string[], io: Io): Promise<number> {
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
      allowPositionals: name === 'measure',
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
