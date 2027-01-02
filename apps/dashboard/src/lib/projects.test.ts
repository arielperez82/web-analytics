import { describe, expect, it } from "vitest";

import { loadProjects, publicProjects } from "./projects";

type Entry = Readonly<Record<string, unknown>>;

const entry = (overrides: Entry = {}): Entry => ({
  id: "acme",
  name: "Acme",
  host: "https://api.tinybird.test",
  tokenEnv: "ACME_READ_TOKEN",
  tenant: "acme-tenant",
  ...overrides,
});

const envWith = (entries: readonly Entry[], extra: Readonly<Record<string, string>> = {}) => ({
  DASHBOARD_PROJECTS: JSON.stringify(entries),
  ACME_READ_TOKEN: "secret-acme",
  GLOBEX_READ_TOKEN: "secret-globex",
  ...extra,
});

const globex = entry({ id: "globex", name: "Globex", tokenEnv: "GLOBEX_READ_TOKEN", tenant: "globex-tenant" });

const errorOf = (env: Readonly<Record<string, string | undefined>>): string => {
  const loaded = loadProjects(env);
  if (!("error" in loaded)) throw new Error("the settings were accepted");
  return loaded.error;
};

const projectsOf = (env: Readonly<Record<string, string | undefined>>) => {
  const loaded = loadProjects(env);
  if ("error" in loaded) throw new Error(loaded.error);
  return loaded.projects;
};

describe("loadProjects with a list", () => {
  it("reads each project's workspace, tenant and goals, with the token from the variable it names", () => {
    const goals = [{ name: "Signed up", path: "/welcome" }];

    expect(projectsOf(envWith([entry({ goals }), globex]))).toEqual([
      {
        id: "acme",
        name: "Acme",
        tinybird: { host: "https://api.tinybird.test", token: "secret-acme" },
        tenantId: "acme-tenant",
        goals,
        goalErrors: [],
      },
      {
        id: "globex",
        name: "Globex",
        tinybird: { host: "https://api.tinybird.test", token: "secret-globex" },
        tenantId: "globex-tenant",
        goals: [],
        goalErrors: [],
      },
    ]);
  });

  it("lets two projects share one workspace and token", () => {
    const sibling = entry({ id: "acme-blog", name: "Acme blog", tenant: "blog" });

    expect(projectsOf(envWith([entry(), sibling])).map(({ tinybird, tenantId }) => [tinybird.token, tenantId])).toEqual([
      ["secret-acme", "acme-tenant"],
      ["secret-acme", "blog"],
    ]);
  });

  it("drops the slash at the end of a host", () => {
    expect(projectsOf(envWith([entry({ host: "https://api.tinybird.test/" })]))[0]?.tinybird.host).toBe("https://api.tinybird.test");
  });

  it.each(["http://localhost:7181", "http://127.0.0.1:7181"])("accepts a local host without https: %s", (host) => {
    expect(projectsOf(envWith([entry({ host })]))[0]?.tinybird.host).toBe(host);
  });

  it("keeps a project whose goal is malformed, and says what is wrong with the goal", () => {
    const [project] = projectsOf(envWith([entry({ goals: [{ name: "Bad", path: "no-slash" }] })]));

    expect(project?.goals).toEqual([]);
    expect(project?.goalErrors).toEqual(["Bad needs a path starting with / and without %, ? or #, or an event"]);
  });

  it("says which project's goals are not a list", () => {
    expect(projectsOf(envWith([entry({ goals: "nope" })]))[0]?.goalErrors).toEqual(["The goals of project acme must be a JSON array"]);
  });

  it.each([
    ["blank", "  ", "DASHBOARD_PROJECTS is set but blank"],
    ["not JSON", "[{", "DASHBOARD_PROJECTS is not valid JSON"],
    ["not a list", "{}", "DASHBOARD_PROJECTS must be a JSON array with at least one project"],
    ["empty", "[]", "DASHBOARD_PROJECTS must be a JSON array with at least one project"],
    ["a list of something else", "[1]", "Project 1 is not an object"],
  ])("refuses a list that is %s", (_label, raw, message) => {
    expect(errorOf({ DASHBOARD_PROJECTS: raw })).toBe(message);
  });

  it.each([
    ["no id", { id: undefined }, "Project 1 needs an id of 1 to 40 lowercase letters, digits or -"],
    ["an id with other characters", { id: "Acme Co" }, "Project 1 needs an id of 1 to 40 lowercase letters, digits or -"],
    ["no name", { name: " " }, "Project acme needs a name of 1 to 60 characters"],
    ["a host that is not a URL", { host: "api.tinybird.test" }, "Project acme needs a host such as https://api.tinybird.co"],
    ["a remote host without https", { host: "http://api.tinybird.test" }, "Project acme needs a host such as https://api.tinybird.co"],
    ["a host with a path", { host: "https://api.tinybird.test/v0" }, "Project acme needs a host such as https://api.tinybird.co"],
    ["a host with a login", { host: "https://me:pass@api.tinybird.test" }, "Project acme needs a host such as https://api.tinybird.co"],
    ["no tenant", { tenant: undefined }, "Project acme needs a tenant"],
    ["a blank tenant", { tenant: " " }, "Project acme needs a tenant"],
    ["no token variable", { tokenEnv: undefined }, "Project acme needs a tokenEnv: the name of the variable that holds its read token"],
    ["a token variable that is unset", { tokenEnv: "MISSING_TOKEN" }, "Project acme reads its token from MISSING_TOKEN, which is not set"],
  ])("refuses a project with %s", (_label, overrides, message) => {
    expect(errorOf(envWith([entry(overrides)]))).toBe(message);
  });

  it("does not repeat what was put in tokenEnv when it is not a variable name, since it may be the token itself", () => {
    const message = errorOf(envWith([entry({ tokenEnv: "p.eyJ1IjoiYWNtZSJ9" })]));

    expect(message).toBe("Project acme needs a tokenEnv: the name of the variable that holds its read token");
  });

  it("refuses a token written into the list", () => {
    const message = errorOf(envWith([entry({ token: "p.secret" })]));

    expect(message).toBe("Project acme has a token in the list; put it in a variable and name that in tokenEnv");
  });

  it("refuses two projects with one id", () => {
    expect(errorOf(envWith([entry(), entry({ name: "Again" })]))).toBe("Two projects have the id acme");
  });

  it("refuses the whole list when one project is wrong, rather than leaving it out", () => {
    expect(errorOf(envWith([entry(), entry({ id: "globex", tenant: "" })]))).toBe("Project globex needs a tenant");
  });

  it.each(["TINYBIRD_TOKEN", "DASHBOARD_TENANT_ID", "DASHBOARD_GOALS"])(
    "refuses %s beside the list, which would otherwise be ignored without a word",
    (name) => {
      expect(errorOf(envWith([entry()], { [name]: "x" }))).toBe(`${name} is not used with DASHBOARD_PROJECTS: move it into a project`);
    },
  );

  it("lets a project name TINYBIRD_TOKEN as its variable", () => {
    expect(projectsOf(envWith([entry({ tokenEnv: "TINYBIRD_TOKEN" })], { TINYBIRD_TOKEN: "one" }))[0]?.tinybird.token).toBe("one");
  });

  it("allows TINYBIRD_HOST beside the list, since the tracking proxy uses it", () => {
    expect(projectsOf(envWith([entry()], { TINYBIRD_HOST: "https://tracking.test" }))).toHaveLength(1);
  });
});

describe("loadProjects without a list", () => {
  it("makes one project of the single settings", () => {
    expect(
      projectsOf({
        TINYBIRD_HOST: "http://tb.test",
        TINYBIRD_TOKEN: "one",
        DASHBOARD_TENANT_ID: "acme",
        DASHBOARD_GOALS: JSON.stringify([{ name: "Signed up", path: "/welcome" }]),
      }),
    ).toEqual([
      {
        id: "default",
        name: "Default",
        tinybird: { host: "http://tb.test", token: "one" },
        tenantId: "acme",
        goals: [{ name: "Signed up", path: "/welcome" }],
        goalErrors: [],
      },
    ]);
  });

  it("leaves the tenant open when none is pinned, and hands on a blank one to be refused", () => {
    expect(projectsOf({ TINYBIRD_TOKEN: "one" }).map(({ tenantId }) => tenantId)).toEqual([undefined]);
    expect(projectsOf({ TINYBIRD_TOKEN: "one", DASHBOARD_TENANT_ID: "" })[0]?.tenantId).toBe("");
  });

  it.each([{}, { TINYBIRD_TOKEN: "" }, { TINYBIRD_HOST: "https://tracking.test" }])(
    "has no projects without a token to read one with, whatever else is set: %j",
    (env) => {
      expect(projectsOf(env)).toEqual([]);
    },
  );
});

describe("a pinned tenant without a token", () => {
  it("is a mistake to put right, not a dashboard without projects", () => {
    expect(loadProjects({ DASHBOARD_TENANT_ID: "acme" })).toEqual({
      error: "DASHBOARD_TENANT_ID is set, but TINYBIRD_TOKEN is not",
    });
  });
});

describe("publicProjects", () => {
  it("gives the browser names and goals, and nothing about the workspace", () => {
    const shown = publicProjects(projectsOf(envWith([entry(), globex])));

    expect(shown).toEqual([
      { id: "acme", name: "Acme", goals: [], goalErrors: [] },
      { id: "globex", name: "Globex", goals: [], goalErrors: [] },
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/secret|tinybird|tenant|TOKEN/);
  });
});
