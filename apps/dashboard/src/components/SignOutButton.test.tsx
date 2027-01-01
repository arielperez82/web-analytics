// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SignOutButton } from "./SignOutButton";

const signOut = vi.fn();
vi.mock("next-auth/react", () => ({ signOut: (options: unknown) => signOut(options) }));

afterEach(() => {
  cleanup();
  signOut.mockClear();
  vi.unstubAllGlobals();
});

it("signs out all the same when forgetting them gets no answer", { timeout: 10_000 }, async () => {
  vi.stubGlobal(
    "fetch",
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("gave up")))),
  );
  render(<SignOutButton />);

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  await waitFor(() => expect(signOut).toHaveBeenCalledOnce(), { timeout: 6000 });
});

it("forgets pasted projects, then signs out", async () => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${url}`);
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  render(<SignOutButton />);

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  await waitFor(() => expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/login" }));
  expect(sent).toEqual(["DELETE /api/projects"]);
});
