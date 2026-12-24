import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SessionSource } from '@balise/evidence';
import type { Io } from './io.js';

declare const BALISE_VERSION: string | undefined;
/** set by the build. a run straight from the sources says so. */
export const TOOL = `balise ${typeof BALISE_VERSION === 'string' ? BALISE_VERSION : 'dev'}`;

/** the commit under measurement: what ci says it is, otherwise what git says, otherwise nothing. */
export async function sourceOf(io: Io, folder: string): Promise<SessionSource> {
  const { GITHUB_HEAD_REF, GITHUB_REF_NAME, GITHUB_SHA, BALISE_COMMIT } = io.env;
  if (GITHUB_SHA !== undefined) {
    return {
      tool: TOOL,
      // on a pull request GITHUB_SHA is a merge nobody pushed, so the action passes the head.
      commit: BALISE_COMMIT || GITHUB_SHA,
      branch: GITHUB_HEAD_REF || GITHUB_REF_NAME || null,
    };
  }
  const git = async (...args: string[]) => {
    try {
      const { stdout } = await promisify(execFile)('git', args, { cwd: folder });
      return stdout.trim() || null;
    } catch {
      return null;
    }
  };
  const [commit, branch] = await Promise.all([git('rev-parse', 'HEAD'), git('branch', '--show-current')]);
  return { tool: TOOL, commit, branch };
}
