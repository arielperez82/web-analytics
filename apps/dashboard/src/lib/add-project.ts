import { type Paste, readPaste } from "./paste";
import { allowsLocal, pastedCookieName, pastedIdOf, projectsFor, sealPaste } from "./pasted-projects";

type Cookie = { readonly name: string; readonly value: string };

type AddRequest = {
  readonly body: unknown;
  readonly email: string;
  readonly signIn: string | undefined;
  readonly cookies: readonly Cookie[];
};

type AddDeps = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly newId: () => string;
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

type Added = {
  readonly status: number;
  readonly body: unknown;
  readonly cookie?: Cookie;
  /** Cookies of projects this viewer cannot open: run out, or pasted by someone else. */
  readonly unreadable?: readonly string[];
};

/** Each holds up to a kilobyte of token, and every request carries them all. */
export const MAX_PASTED = 5;

const refused = (status: number, error: string): Added => ({ status, body: { error } });

const NOT_ALLOWED: readonly number[] = [401, 403];
const USE_DASHBOARD_TOKEN = "Paste the one named dashboard, from Tokens in Tinybird.";

/** Undefined when the token reads the reports and is not an admin one. Its other permissions are not checked. */
const problemWith = async ({ host, token }: Paste, fetch: AddDeps["fetch"]): Promise<Added | undefined> => {
  // A redirect is an answer like any other, so the token never follows one. Cloudflare Workers refuse redirect: "error".
  const ask = async (path: string): Promise<number | undefined> => {
    try {
      const { status } = await fetch(`${host}${path}`, { headers: { Authorization: `Bearer ${token}` }, redirect: "manual" });
      return status;
    } catch {
      return undefined;
    }
  };
  const [reports, tokens] = await Promise.all([ask("/v0/pipes/tenants.json"), ask("/v0/tokens/")]);
  if (tokens === 200) return refused(422, `That is an admin token, which can change the workspace. ${USE_DASHBOARD_TOKEN}`);
  if (reports !== undefined && NOT_ALLOWED.includes(reports))
    return refused(422, `The workspace does not accept that token for its reports. ${USE_DASHBOARD_TOKEN}`);
  if (reports === 404) return refused(422, "That workspace does not have web-analytics deployed yet.");
  return reports === 200 && tokens !== undefined && NOT_ALLOWED.includes(tokens)
    ? undefined
    : refused(502, "The workspace could not be reached. Check the address, then try again.");
};

export const addProject = async ({ body, email, signIn, cookies }: AddRequest, { env, newId, fetch }: AddDeps): Promise<Added> => {
  if (!email) return refused(401, "Unauthorized");
  if (!signIn) return refused(401, "Sign out, then sign in again to add a project.");
  const secret = env.NEXTAUTH_SECRET;
  if (!secret) return refused(500, "NEXTAUTH_SECRET is not set");
  const paste = readPaste(body, { allowLocal: allowsLocal(env) });
  if ("error" in paste) return refused(400, paste.error);
  const loaded = await projectsFor({ env, cookies, email, signIn });
  if ("error" in loaded) return refused(500, loaded.error);
  const readable = loaded.projects.filter(({ pasted }) => pasted).map(({ id }) => pastedCookieName(id));
  if (readable.length >= MAX_PASTED)
    return refused(409, `You can add ${MAX_PASTED} projects at a time. Remove one first.`);
  const problem = await problemWith(paste, fetch);
  if (problem !== undefined) return problem;
  const id = newId();
  return {
    status: 201,
    body: { id },
    cookie: { name: pastedCookieName(id), value: await sealPaste({ paste, email, signIn, secret }) },
    unreadable: cookies.map(({ name }) => name).filter((name) => pastedIdOf(name) !== undefined && !readable.includes(name)),
  };
};
