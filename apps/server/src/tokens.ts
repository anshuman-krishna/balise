import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { z } from 'zod';
import { OrganizationId } from '@balise/schemas';

/** a token adds to a register, or reads it. a machine that does both carries both. */
export const Scope = z.enum(['ingest', 'read']);
export type Scope = z.infer<typeof Scope>;

/** it names a folder on the server, so it is held to what a folder of ours is called. */
export const Tenant = OrganizationId.regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

const Issued = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{12}$/),
  /** sha-256 of the secret. it is 256 random bits, which leaves nothing to guess slowly. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  organization: Tenant,
  scopes: z.array(Scope).min(1),
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().optional(),
});
export type IssuedToken = z.infer<typeof Issued>;

/** who a request speaks for. nothing else in a request says so. */
export interface Holder {
  tokenId: string;
  organization: OrganizationId;
  scopes: readonly Scope[];
}

export interface Tokens {
  /** null for a token that is unknown, wrong, expired or withdrawn: whoever asks is not told which. */
  holderOf(token: string): Promise<Holder | null>;
  /** whether a token that opened a session is still good. */
  isLive(tokenId: string): Promise<boolean>;
}

const SHAPE = /^balise_([0-9a-f]{12})_([\w-]{43})$/;
const digestOf = (secret: string) => createHash('sha256').update(secret).digest();
const isLive = (token: IssuedToken, now: Date) => token.revokedAt === undefined && Date.parse(token.expiresAt) > now.getTime();

function mint(): { id: string; secret: string; token: string } {
  const id = randomBytes(6).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return { id, secret, token: `balise_${id}_${secret}` };
}

export interface TokenFile extends Tokens {
  list(): Promise<IssuedToken[]>;
  /** the token itself is in the answer and nowhere else. */
  create(request: Pick<IssuedToken, 'organization' | 'scopes' | 'name'> & { days: number }): Promise<{ token: string; issued: IssuedToken }>;
  /** false when there is no such token. */
  revoke(id: string): Promise<boolean>;
}

export function openTokens(path: string, now: () => Date = () => new Date()): TokenFile {
  const list = async (): Promise<IssuedToken[]> => {
    const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]';
      throw error;
    });
    return z.array(Issued).parse(JSON.parse(text));
  };

  /** the new file is also the lock: whoever cannot create it is not the only one writing. */
  const change = async <T>(edit: (tokens: IssuedToken[]) => T): Promise<T> => {
    const draft = await open(`${path}.new`, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
      throw new Error(`someone else is changing the tokens. if nobody is, delete ${path}.new`);
    });
    try {
      const tokens = await list();
      const result = edit(tokens);
      await draft.writeFile(`${JSON.stringify(tokens, null, 2)}\n`);
      await draft.sync();
      await draft.close();
      await rename(`${path}.new`, path);
      return result;
    } catch (error) {
      await draft.close();
      await rm(`${path}.new`, { force: true });
      throw error;
    }
  };

  return {
    list,
    holderOf: async (token) => {
      const [, id, secret] = SHAPE.exec(token) ?? [];
      if (id === undefined || secret === undefined) return null;
      const issued = (await list()).find((one) => one.id === id);
      if (issued === undefined || !timingSafeEqual(digestOf(secret), Buffer.from(issued.digest, 'hex'))) return null;
      return isLive(issued, now()) ? { tokenId: id, organization: issued.organization, scopes: issued.scopes } : null;
    },
    isLive: async (tokenId) => (await list()).some((token) => token.id === tokenId && isLive(token, now())),
    create: ({ days, ...request }) =>
      change((tokens) => {
        const { id, secret, token } = mint();
        const issued = Issued.parse({
          ...{ id, digest: digestOf(secret).toString('hex'), ...request },
          createdAt: now().toISOString(),
          expiresAt: new Date(now().getTime() + days * 86_400_000).toISOString(),
        });
        tokens.push(issued);
        return { token, issued };
      }),
    revoke: (id) =>
      change((tokens) => {
        const token = tokens.find((one) => one.id === id);
        if (token === undefined) return false;
        token.revokedAt ??= now().toISOString();
        return true;
      }),
  };
}

/** the one token of a server that shows a folder to whoever started it. it lives as long as the process. */
export function singleToken(organization: OrganizationId): Tokens & { token: string } {
  const { id, secret, token } = mint();
  const digest = digestOf(secret);
  return {
    token,
    holderOf: async (offered) => {
      const [, , given] = SHAPE.exec(offered) ?? [];
      const right = given !== undefined && timingSafeEqual(digestOf(given), digest);
      return right ? { tokenId: id, organization, scopes: ['read'] } : null;
    },
    isLive: async (tokenId) => tokenId === id,
  };
}
