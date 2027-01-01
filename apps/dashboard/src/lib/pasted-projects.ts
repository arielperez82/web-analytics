import { decode, encode } from "next-auth/jwt";

import { type Paste, readPaste } from "./paste";
import { isPastedId } from "./pasted-id";
import { type LoadedProjects, loadProjects, type Project } from "./projects";

type Env = Readonly<Record<string, string | undefined>>;
type Cookie = { readonly name: string; readonly value: string };
type Sealer = { readonly email: string; readonly signIn: string; readonly secret: string };

/** A working day: browsers can restore a session's cookies after a restart, so they also run out by themselves. */
const LASTS_SECONDS = 12 * 60 * 60;

/** Separates these from sign-in cookies, which are sealed with the same secret, so neither passes for the other. */
const SALT = "pasted-project";
const COOKIE_PREFIX = "project.";

export const pastedCookieName = (id: string): string => `${COOKIE_PREFIX}${id}`;

export const pastedIdOf = (cookieName: string): string | undefined => {
  const id = cookieName.startsWith(COOKIE_PREFIX) ? cookieName.slice(COOKIE_PREFIX.length) : "";
  return isPastedId(id) ? id : undefined;
};

export const allowsLocal = (env: Env): boolean => env.NODE_ENV !== "production";

/** Secure unless the dashboard's own address is plain http, where a browser would silently drop a secure cookie. */
export const pastedCookieOptions = (env: Env) =>
  ({ httpOnly: true, sameSite: "lax", path: "/", secure: !env.NEXTAUTH_URL?.startsWith("http://") }) as const;

export const sealPaste = ({ paste: { name, host, token }, email, signIn, secret }: Sealer & { readonly paste: Paste }): Promise<string> =>
  encode({ token: { name, host, token, email, signIn }, secret, salt: SALT, maxAge: LASTS_SECONDS });

const openPaste = async (sealed: string, { email, signIn, secret }: Sealer, allowLocal: boolean): Promise<Paste | undefined> => {
  const opened = await decode({ token: sealed, secret, salt: SALT }).catch(() => null);
  if (opened?.email !== email || opened.signIn !== signIn) return undefined;
  const paste = readPaste(opened, { allowLocal });
  return "error" in paste ? undefined : paste;
};

const pastedProject = (id: string, { name, host, token }: Paste): Project => ({
  id,
  name,
  tinybird: { host, token },
  tenantId: undefined,
  goals: [],
  goalErrors: [],
  pasted: true,
});

/** Every project this viewer can see: the configured ones, then the ones pasted in during this sign-in. */
export const projectsFor = async ({
  env,
  cookies,
  email,
  signIn,
}: {
  readonly env: Env;
  readonly cookies: readonly Cookie[];
  readonly email: string;
  readonly signIn: string | undefined;
}): Promise<LoadedProjects> => {
  const loaded = loadProjects(env);
  const secret = env.NEXTAUTH_SECRET;
  if ("error" in loaded || !secret || !signIn) return loaded;
  const pasted = await Promise.all(
    cookies.map(async ({ name, value }) => {
      const id = pastedIdOf(name);
      const paste = id === undefined ? undefined : await openPaste(value, { email, signIn, secret }, allowsLocal(env));
      return id === undefined || paste === undefined ? [] : [pastedProject(id, paste)];
    }),
  );
  return { projects: [...loaded.projects, ...pasted.flat()] };
};
