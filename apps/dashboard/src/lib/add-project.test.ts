import { describe, expect, it } from "vitest";

import { addProject, MAX_PASTED } from "./add-project";
import { pastedCookieName, projectsFor, sealPaste } from "./pasted-projects";

const EMAIL = "owner@example.com";
const SIGN_IN = "first-sign-in";
const HOST = "https://api.us-east.aws.tinybird.co";
const TOKEN = "p.read-token";
const env = { NEXTAUTH_SECRET: "test-secret", NODE_ENV: "production" };
const typed = { name: "Northwind", host: HOST, token: TOKEN };

type Answer = { readonly status: number; readonly body?: unknown };

const READ_TOKEN: Readonly<Record<string, Answer>> = {
  "/v0/pipes/tenants.json": { status: 200, body: { data: [] } },
  "/v0/tokens/": { status: 403, body: { error: "forbidden" } },
};

const add = async ({
  body = typed as unknown,
  email = EMAIL,
  signIn = SIGN_IN,
  answers = {} as Readonly<Record<string, Answer | "down">>,
  cookies = [] as readonly { readonly name: string; readonly value: string }[],
  settings = env as Readonly<Record<string, string | undefined>>,
} = {}) => {
  const asked: { readonly url: string; readonly init: RequestInit | undefined }[] = [];
  const result = await addProject(
    { body, email, signIn, cookies },
    {
      env: settings,
      newId: () => "pasted-1a2b3c4d",
      fetch: (url, init) => {
        asked.push({ url, init });
        const answer = { ...READ_TOKEN, ...answers }[new URL(url).pathname];
        if (answer === undefined || answer === "down") return Promise.reject(new Error(`no answer with ${TOKEN}`));
        return Promise.resolve(new Response(JSON.stringify(answer.body ?? {}), { status: answer.status }));
      },
    },
  );
  return { ...result, asked };
};

describe("addProject", () => {
  it("adds a workspace that has no data yet, in a cookie the viewer's later requests read it from", async () => {
    const { status, body, cookie } = await add();

    expect({ status, body }).toEqual({ status: 201, body: { id: "pasted-1a2b3c4d" } });
    expect(cookie?.name).toBe(pastedCookieName("pasted-1a2b3c4d"));
    expect(await projectsFor({ env, cookies: cookie === undefined ? [] : [cookie], email: EMAIL, signIn: SIGN_IN })).toMatchObject({
      projects: [{ id: "pasted-1a2b3c4d", name: "Northwind", tinybird: { host: HOST, token: TOKEN } }],
    });
  });

  it("sends the token only to the workspace, in a header, and follows no redirect with it", async () => {
    const { asked } = await add();

    expect(asked.length).toBeGreaterThan(0);
    for (const { url, init } of asked) {
      expect(new URL(url).origin).toBe(HOST);
      expect(url).not.toContain(TOKEN);
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
      expect(init?.redirect).toBe("manual");
    }
  });

  it("asks no workspace for a viewer who is not signed in", async () => {
    const { status, asked, cookie } = await add({ email: "" });

    expect([status, asked, cookie]).toEqual([401, [], undefined]);
  });

  it("asks a viewer whose sign-in has no id to sign in again, and asks no workspace", async () => {
    const { status, body, asked, cookie } = await add({ signIn: "" });

    expect([status, asked, cookie]).toEqual([401, [], undefined]);
    expect(body).toHaveProperty("error", expect.stringContaining("Sign out, then sign in again"));
  });

  it("says what is wrong with what was typed, and asks no workspace", async () => {
    const { status, body, asked } = await add({ body: { ...typed, host: "https://evil.com" } });

    expect(status).toBe(400);
    expect(body).toHaveProperty("error", expect.stringContaining("API address"));
    expect(asked).toEqual([]);
  });

  it.each<[string, Readonly<Record<string, Answer | "down">>, number, RegExp]>([
    ["an admin token", { "/v0/tokens/": { status: 200, body: { tokens: [] } } }, 422, /admin token.*named dashboard/],
    ["a token the workspace refuses", { "/v0/pipes/tenants.json": { status: 403 } }, 422, /does not accept.*named dashboard/],
    ["a token the workspace does not know", { "/v0/pipes/tenants.json": { status: 401 } }, 422, /does not accept/],
    ["a workspace without the reports", { "/v0/pipes/tenants.json": { status: 404 } }, 422, /does not have web-analytics/],
    ["a workspace that fails", { "/v0/pipes/tenants.json": { status: 500 } }, 502, /could not be reached/],
    ["an address that sends the token elsewhere", { "/v0/pipes/tenants.json": { status: 302 } }, 502, /could not be reached/],
    ["a workspace that is down", { "/v0/pipes/tenants.json": "down" }, 502, /could not be reached/],
    ["a token whose reach cannot be checked", { "/v0/tokens/": { status: 500 } }, 502, /could not be reached/],
  ])("keeps nothing of %s, and says so without repeating the token", async (_label, answers, status, error) => {
    const result = await add({ answers });

    expect(result.status).toBe(status);
    expect(result.body).toHaveProperty("error", expect.stringMatching(error));
    expect(JSON.stringify(result.body)).not.toContain(TOKEN);
    expect(result.cookie).toBeUndefined();
  });

  const heldBy = (email: string) =>
    Promise.all(
      Array.from({ length: MAX_PASTED }, async (_, index) => ({
        name: pastedCookieName(`pasted-0000000${index}`),
        value: await sealPaste({ paste: typed, email, signIn: SIGN_IN, secret: env.NEXTAUTH_SECRET }),
      })),
    );

  it("stops at a few projects, so the cookies still fit in a request", async () => {
    const cookies = await heldBy(EMAIL);

    const { status, body, asked } = await add({ cookies });

    expect(status).toBe(409);
    expect(body).toHaveProperty("error", expect.stringContaining("Remove one"));
    expect(asked).toEqual([]);
    expect(await add({ cookies: cookies.slice(1) })).toMatchObject({ status: 201, unreadable: [] });
  });

  it("does not count the configured projects towards that", async () => {
    const settings = { ...env, TINYBIRD_HOST: HOST, TINYBIRD_TOKEN: "configured" };

    expect((await add({ settings, cookies: (await heldBy(EMAIL)).slice(1) })).status).toBe(201);
  });

  it("does not count projects the viewer cannot see, and names their cookies to be dropped", async () => {
    const cookies = await heldBy("someone@example.com");

    const { status, unreadable } = await add({ cookies: [...cookies, { name: "next-auth.session-token", value: "x" }] });

    expect(status).toBe(201);
    expect(unreadable).toEqual(cookies.map(({ name }) => name));
  });

  it("adds nothing beside project settings that are wrong", async () => {
    const { status, body, asked } = await add({ settings: { ...env, DASHBOARD_PROJECTS: "nonsense" } });

    expect([status, body, asked]).toEqual([500, { error: "DASHBOARD_PROJECTS is not valid JSON" }, []]);
  });

  it("refuses without a secret to seal the token with", async () => {
    const { status, asked } = await add({ settings: { NODE_ENV: "production" } });

    expect([status, asked]).toEqual([500, []]);
  });
});
