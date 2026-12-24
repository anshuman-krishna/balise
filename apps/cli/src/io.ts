import { catalogs, type Catalog, type Locale } from '@balise/i18n';

/** everything a command touches outside its own folder. tests pass their own. */
export interface Io {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  out: (text: string) => void;
  err: (text: string) => void;
  /** overwrites one line on a terminal, and says nothing anywhere else. */
  progress: (text: string | null) => void;
  now: () => Date;
  systemLocale: string;
}

/** a request the tool cannot act on. printed without a stack, exit code 2. */
export class UsageError extends Error {}

export function localeFrom(io: Io, asked: string | undefined): Locale {
  const wanted = asked ?? io.env.BALISE_LANG;
  if (wanted === 'fr' || wanted === 'en') return wanted;
  if (wanted !== undefined && wanted !== '') throw new UsageError('--lang: fr, en');
  return io.systemLocale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

export interface Session {
  io: Io;
  locale: Locale;
  /** the whole catalog: metric names and verdicts are the ones the screens use. */
  t: Catalog;
}

export function openSession(io: Io, lang: string | undefined): Session {
  const locale = localeFrom(io, lang);
  return { io, locale, t: catalogs[locale] };
}
