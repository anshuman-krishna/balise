import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { packagedFonts } from '@balise/documents/fonts';
import { fill } from '@balise/i18n';
import { loadSite, openData, singleToken, startServer, type ServerOptions, type Site } from '@balise/server';
import { UsageError, type Session } from '../io.js';
import { TOOL } from '../source.js';
import { organizationOf, type Workspace } from '../workspace.js';

export interface ServeCommand {
  port: number;
  host: string;
  /** where the registers of several organisations are kept. without it, this folder is shown to this machine. */
  data?: string;
  publicUrl?: string;
  proxy?: string;
}

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];

/** what shows the registers. a tool can be built without it. */
const appOf = ({ io }: Session): Promise<Site | undefined> =>
  loadSite(io.app).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });

export async function serve(session: Session, workspace: () => Promise<Workspace>, command: ServeCommand): Promise<number> {
  const { io, t } = session;
  const { errors, serve: strings } = t.cli;
  const { port, host, data, proxy } = command;
  const publicUrl = command.publicUrl === undefined ? undefined : URL.parse(command.publicUrl);
  if (publicUrl === null || (publicUrl !== undefined && publicUrl.protocol !== 'https:')) throw new UsageError(errors.badPublicUrl);
  if (proxy !== undefined && isIP(proxy) === 0) throw new UsageError(errors.badProxy);
  // what is open to others has to say so: its name, and that something answers https for it.
  if (!LOOPBACK.includes(host) && (publicUrl === undefined || data === undefined)) throw new UsageError(errors.openToAll);

  const site = await appOf(session);
  const common: Pick<ServerOptions, 'fonts' | 'tool'> & Partial<ServerOptions> = {
    ...{ fonts: await packagedFonts(), tool: TOOL },
    ...(site === undefined ? {} : { site }),
    ...(publicUrl === undefined ? {} : { publicUrl }),
    ...(proxy === undefined ? {} : { proxy }),
  };
  let options: ServerOptions;
  let key = '';
  if (data === undefined) {
    if (site === undefined) throw new UsageError(errors.noApp);
    const shown = await workspace();
    const single = singleToken(await organizationOf(shown));
    key = `#token=${single.token}`;
    options = { ...common, tokens: single, holdingOf: () => ({ register: shown.register, folder: shown.folder }) };
  } else {
    options = { ...common, ...(await openData(resolve(io.cwd, data), io.now)), log: io.out };
  }

  const server = await startServer(options, { host, port });
  const address = `http://${host.includes(':') ? `[${host}]` : host}:${server.port}/${key}`;
  io.out(fill(data === undefined ? strings.own : strings.shared, { address }));
  if (site === undefined) io.out(strings.noApp);
  if (publicUrl !== undefined && proxy === undefined) io.out(fill(strings.oneVisitor, { address: publicUrl.origin }));
  await io.stopped();
  await server.close();
  return 0;
}
