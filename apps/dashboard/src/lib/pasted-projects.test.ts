import { encode } from "next-auth/jwt";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pastedCookieName, pastedCookieOptions, pastedIdOf, projectsFor, sealPaste } from "./pasted-projects";
import { publicProjects } from "./projects";

const EMAIL = "owner@example.com";
const SIGN_IN = "first-sign-in";
const env = { NEXTAUTH_SECRET: "test-secret" };
const paste = { name: "Northwind", host: "https://api.us-east.aws.tinybird.co", token: "p.read-token" };
const configured = { TINYBIRD_HOST: "https://api.tinybird.co", TINYBIRD_TOKEN: "one" };

const cookie = async (id: string, sealed = paste, { email = EMAIL, signIn = SIGN_IN } = {}) => ({
  name: pastedCookieName(id),
  value: await sealPaste({ paste: sealed, email, signIn, secret: env.NEXTAUTH_SECRET }),
});

const loadedFrom = async (cookies: readonly { readonly name: string; readonly value: string }[], changes = {}) => {
  const loaded = await projectsFor({ env: { ...env, ...changes }, cookies, email: EMAIL, signIn: SIGN_IN });
  if ("error" in loaded) throw new Error(loaded.error);
  return loaded.projects;
};

afterEach(() => {
  vi.useRealTimers();
});

describe("projectsFor", () => {
  it("reads a pasted project back for the person who pasted it, with no tenant pinned", async () => {
    expect(await loadedFrom([await cookie("pasted-1a2b3c4d")])).toEqual([
      {
        id: "pasted-1a2b3c4d",
        name: "Northwind",
        tinybird: { host: paste.host, token: paste.token },
        tenantId: undefined,
        goals: [],
        goalErrors: [],
        pasted: true,
      },
    ]);
  });

  it("lists pasted projects after the configured ones", async () => {
    const cookies = [await cookie("pasted-00000001"), await cookie("pasted-00000002", { ...paste, name: "Blog" })];

    expect((await loadedFrom(cookies, configured)).map(({ name }) => name)).toEqual(["Default", "Northwind", "Blog"]);
  });

  it("keeps the token out of the cookie's text and out of what the browser is given", async () => {
    const sealed = await cookie("pasted-1a2b3c4d");
    const shown = publicProjects(await loadedFrom([sealed]));

    expect(sealed.value).not.toContain(paste.token);
    expect(Buffer.from(sealed.value.split(".").join(""), "base64url").toString("latin1")).not.toContain(paste.token);
    expect(shown).toEqual([{ id: "pasted-1a2b3c4d", name: "Northwind", goals: [], goalErrors: [], pasted: true }]);
  });

  it("leaves out a project another person pasted in the same browser", async () => {
    expect(await loadedFrom([await cookie("pasted-1a2b3c4d", paste, { email: "someone@example.com" })])).toEqual([]);
  });

  it("leaves out a project the same person pasted in an earlier sign-in, even when its cookie is still there", async () => {
    expect(await loadedFrom([await cookie("pasted-1a2b3c4d", paste, { signIn: "earlier-sign-in" })])).toEqual([]);
  });

  it("shows only the configured projects to a sign-in that has no id", async () => {
    const loaded = await projectsFor({
      env: { ...env, ...configured },
      cookies: [await cookie("pasted-1a2b3c4d", paste, { signIn: "" })],
      email: EMAIL,
      signIn: undefined,
    });

    expect(loaded).toMatchObject({ projects: [{ id: "default" }] });
    expect("projects" in loaded && loaded.projects).toHaveLength(1);
  });

  it("leaves out a project after twelve hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 1) });
    const sealed = await cookie("pasted-1a2b3c4d");
    vi.setSystemTime(Date.UTC(2027, 0, 1, 11, 59));
    expect(await loadedFrom([sealed])).toHaveLength(1);

    vi.setSystemTime(Date.UTC(2027, 0, 1, 12, 1));

    expect(await loadedFrom([sealed])).toEqual([]);
  });

  it("leaves out a cookie it did not seal as a project: nonsense, another secret, or a sign-in cookie", async () => {
    const name = pastedCookieName("pasted-1a2b3c4d");
    const signIn = await encode({ token: { email: EMAIL, signIn: SIGN_IN, ...paste }, secret: env.NEXTAUTH_SECRET });
    const foreign = await sealPaste({ paste, email: EMAIL, signIn: SIGN_IN, secret: "another-secret" });

    for (const value of ["", "nonsense", signIn, foreign]) expect(await loadedFrom([{ name, value }])).toEqual([]);
  });

  it("leaves out an address that is not Tinybird's, even when it is sealed", async () => {
    expect(await loadedFrom([await cookie("pasted-1a2b3c4d", { ...paste, host: "https://evil.com" })])).toEqual([]);
  });

  it("takes Tinybird Local outside production only", async () => {
    const local = await cookie("pasted-1a2b3c4d", { ...paste, host: "http://localhost:7181" });

    expect(await loadedFrom([local], { NODE_ENV: "development" })).toHaveLength(1);
    expect(await loadedFrom([local], { NODE_ENV: "production" })).toEqual([]);
  });

  it("still stops on a mistake in the settings", async () => {
    const loaded = await projectsFor({
      env: { ...env, DASHBOARD_PROJECTS: "nonsense" },
      cookies: [await cookie("pasted-1a2b3c4d")],
      email: EMAIL,
      signIn: SIGN_IN,
    });

    expect(loaded).toEqual({ error: "DASHBOARD_PROJECTS is not valid JSON" });
  });
});

describe("pastedCookieOptions", () => {
  it.each([
    ["an https dashboard", "https://dash.example.com", true],
    ["a dashboard on plain http, whose browser would drop the cookie", "http://10.0.0.5:3000", false],
    ["a dashboard that does not say", undefined, true],
  ])("decides from the dashboard's own address: %s", (_label, NEXTAUTH_URL, secure) => {
    expect(pastedCookieOptions({ NEXTAUTH_URL }).secure).toBe(secure);
  });

  it("keeps the cookie from scripts and from other sites, and sets no end, so that closing the browser is one", () => {
    expect(pastedCookieOptions({ NEXTAUTH_URL: "https://dash.example.com" })).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: true,
    });
  });
});

describe("pastedIdOf", () => {
  it.each([
    [pastedCookieName("pasted-1a2b3c4d"), "pasted-1a2b3c4d"],
    [pastedCookieName("default"), undefined],
    ["next-auth.session-token", undefined],
    ["pasted-1a2b3c4d", undefined],
  ])("knows its own cookies: %s", (name, id) => {
    expect(pastedIdOf(name)).toBe(id);
  });
});
