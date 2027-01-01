import { describe, expect, it } from "vitest";

import { answerForProject } from "./project-request";
import type { Project } from "./projects";

const project = (id: string): Project => ({
  id,
  name: id,
  tinybird: { host: "https://tb.test", token: `secret-${id}` },
  tenantId: `${id}-tenant`,
  goals: [],
  goalErrors: [],
});

const ask = async (search: string, { authenticated = true, projects = [project("acme"), project("globex")] } = {}) => {
  const asked: string[][] = [];
  const result = await answerForProject(
    { query: new URLSearchParams(search), authenticated, loaded: { projects } },
    ({ project: { id }, query }) => {
      asked.push([id, query.toString()]);
      return Promise.resolve({ status: 200, body: id });
    },
  );
  return { result, asked };
};

describe("answerForProject", () => {
  it("answers from the project that was asked for, without passing its id on", async () => {
    expect(await ask("project=globex&domain=a.com")).toEqual({
      result: { status: 200, body: "globex" },
      asked: [["globex", "domain=a.com"]],
    });
  });

  it("needs no project when there is only one", async () => {
    expect((await ask("domain=a.com", { projects: [project("acme")] })).asked).toEqual([["acme", "domain=a.com"]]);
  });

  it.each([
    ["none is named", "domain=a.com", "project is required"],
    ["a blank one is named", "project=", "project is required"],
    ["an unknown one is named", "project=initech", "Unknown project"],
    ["two are named", "project=acme&project=globex", "Give one project"],
  ])("refuses, and asks no workspace, when there are several projects and %s", async (_label, search, error) => {
    expect(await ask(search)).toEqual({ result: { status: 400, body: { error } }, asked: [] });
  });

  it("refuses an unknown project even when there is only one, so a stale link never shows another project's figures", async () => {
    const { result, asked } = await ask("project=initech", { projects: [project("acme")] });

    expect(result).toEqual({ status: 400, body: { error: "Unknown project" } });
    expect(asked).toEqual([]);
  });

  it("answers a request that names none from the configured project, and never from one that was pasted in", async () => {
    const pasted: Project = { ...project("pasted-1a2b3c4d"), pasted: true };

    expect((await ask("", { projects: [project("default"), pasted] })).asked).toEqual([["default", ""]]);
    expect(await ask("", { projects: [pasted] })).toEqual({
      result: { status: 400, body: { error: "project is required" } },
      asked: [],
    });
    expect((await ask("project=pasted-1a2b3c4d", { projects: [pasted] })).asked).toEqual([["pasted-1a2b3c4d", ""]]);
  });

  it("tells a tab left open after a pasted project ended that it has to be added again", async () => {
    expect((await ask("project=pasted-1a2b3c4d")).result).toEqual({
      status: 400,
      body: { error: expect.stringContaining("Add it again") },
    });
  });

  it("answers 401 before it says anything about projects", async () => {
    expect(await ask("project=initech", { authenticated: false })).toEqual({
      result: { status: 401, body: { error: "Unauthorized" } },
      asked: [],
    });
  });

  it("answers a settings error as 500, and to a signed-in viewer only", async () => {
    const answer = (authenticated: boolean) =>
      answerForProject({ query: new URLSearchParams(), authenticated, loaded: { error: "Project acme needs a tenant" } }, () =>
        Promise.reject(new Error("no project to ask")),
      );

    expect(await answer(true)).toEqual({ status: 500, body: { error: "Project acme needs a tenant" } });
    expect((await answer(false)).status).toBe(401);
  });
});
