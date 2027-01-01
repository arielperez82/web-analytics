import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { addProject } from "@/lib/add-project";
import { jsonBodyOf } from "@/lib/json";
import { pastedIdOf, sendsSecurely } from "@/lib/pasted-projects";
import { currentViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export const POST = async (request: Request) => {
  const { email = "", signIn } = await currentViewer();
  const jar = await cookies();
  const body = await jsonBodyOf(request);
  const added = await addProject(
    { body, email, signIn, cookies: jar.getAll() },
    { env: process.env, newId: () => `pasted-${randomBytes(4).toString("hex")}`, fetch: (url, init) => fetch(url, init) },
  );
  for (const name of added.unreadable ?? []) jar.delete(name);
  if (added.cookie !== undefined)
    jar.set({ ...added.cookie, httpOnly: true, sameSite: "lax", path: "/", secure: sendsSecurely(process.env) });
  return Response.json(added.body, { status: added.status });
};

/** Removes the project named, or every pasted one. It only drops the caller's own cookies, so it needs no sign-in. */
export const DELETE = async (request: Request) => {
  const project = new URL(request.url).searchParams.get("project");
  const jar = await cookies();
  for (const { name } of jar.getAll()) {
    const id = pastedIdOf(name);
    if (id !== undefined && (project === null || project === id)) jar.delete(name);
  }
  return new Response(null, { status: 204 });
};
