import { decode, encode } from "next-auth/jwt";

import { type Paste, readPaste } from "./paste";
import { type LoadedProjects, loadProjects, type Project } from "./projects";

type Env = Readonly<Record<string, string | undefined>>;
type Cookie = { readonly name: string; readonly value: string };
type Viewer = { readonly email: string; readonly secret: string };

/** A working day: browsers can restore a session's cookies after a restart, so they also run out by themselves. */
export const LASTS_SECONDS = 12 * 60 * 60;

/** Separates these from sign-in cookies, which are sealed with the same secret, so neither passes for the other. */
const SALT = "pasted-project";
const COOKIE_PREFIX = "project.";
const PASTED_ID = /^pasted-[0-9a-f]{8}$/;

export const isPastedId = (id: string): boolean => PASTED_ID.test(id);

export const pastedCookieName = (id: string): string => `${COOKIE_PREFIX}${id}`;

export const pastedIdOf = (cookieName: string): string | undefined => {
  const id = cookieName.startsWith(COOKIE_PREFIX) ? cookieName.slice(COOKIE_PREFIX.length) : "";
  return isPastedId(id) ? id : undefined;
};

export const allowsLocal = (env: Env): boolean => env.NODE_ENV !== "production";

export const sealPaste = ({ paste: { name, host, token }, email, secret }: Viewer & { readonly paste: Paste }): Promise<string> =>
  encode({ token: { name, host, token, email }, secret, salt: SALT, maxAge: LASTS_SECONDS });

const openPaste = async (sealed: string, { email, secret }: Viewer, allowLocal: boolean): Promise<Paste | undefined> => {
  const opened = await decode({ token: sealed, secret, salt: SALT }).catch(() => null);
  if (opened?.email !== email) return undefined;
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

/** Every project this viewer can see: the configured ones, then the ones they pasted in since signing in. */
export const projectsFor = async ({
  env,
  cookies,
  email,
}: {
  readonly env: Env;
  readonly cookies: readonly Cookie[];
  readonly email: string;
}): Promise<LoadedProjects> => {
  const loaded = loadProjects(env);
  const secret = env.NEXTAUTH_SECRET;
  if ("error" in loaded || !secret) return loaded;
  const pasted = await Promise.all(
    cookies.map(async ({ name, value }) => {
      const id = pastedIdOf(name);
      const paste = id === undefined ? undefined : await openPaste(value, { email, secret }, allowsLocal(env));
      return id === undefined || paste === undefined ? [] : [pastedProject(id, paste)];
    }),
  );
  return { projects: [...loaded.projects, ...pasted.flat()] };
};
