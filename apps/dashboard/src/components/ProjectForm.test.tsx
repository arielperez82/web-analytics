// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectForm } from "./ProjectForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answering = (status: number, body: unknown) => {
  const sent: { readonly url: string; readonly init: RequestInit | undefined }[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    sent.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
  return sent;
};

const renderForm = () => {
  const opened: string[] = [];
  render(<ProjectForm open={(url) => opened.push(url)} />);
  return opened;
};

const field = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);

const fillAndSend = () => {
  fireEvent.change(field(/Name/), { target: { value: "Northwind" } });
  fireEvent.change(field(/API address/), { target: { value: "https://api.us-east.aws.tinybird.co" } });
  fireEvent.change(field(/Read token/), { target: { value: "p.read-token" } });
  fireEvent.click(screen.getByRole("button", { name: "Add project" }));
};

describe("ProjectForm", () => {
  it("sends what was pasted in the body of the request, and opens the new project", async () => {
    const sent = answering(201, { id: "pasted-1a2b3c4d" });
    const opened = renderForm();

    fillAndSend();

    await waitFor(() => expect(opened).toEqual(["/?project=pasted-1a2b3c4d"]));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("/api/projects");
    expect(sent[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(sent[0]?.init?.body))).toEqual({
      name: "Northwind",
      host: "https://api.us-east.aws.tinybird.co",
      token: "p.read-token",
    });
  });

  it("says why a project was not added, keeps what was typed and lets it be sent again", async () => {
    answering(422, { error: "That is an admin token" });
    const opened = renderForm();

    fillAndSend();

    expect((await screen.findByRole("alert")).textContent).toBe("That is an admin token");
    expect(opened).toEqual([]);
    expect(field(/Name/).value).toBe("Northwind");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add project" }).disabled).toBe(false);
  });

  it("sends once however often it is pressed, and keeps the button focused while it waits", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    renderForm();
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Add project" });
    button.focus();

    fillAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Checking…" }));

    expect(sent).toHaveLength(1);
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
  });

  it("says so when the dashboard itself does not answer", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    renderForm();

    fillAndSend();

    expect((await screen.findByRole("alert")).textContent).toBe("The project could not be added. Try again.");
  });

  it("hides the token without being a password field, which browsers offer to keep, and would not put it in an address even before the page is ready", () => {
    renderForm();

    expect(field(/Read token/).type).toBe("text");
    expect(field(/Read token/).className).toBe("masked");
    expect(field(/Read token/).autocomplete).toBe("off");
    expect(field(/Read token/).form?.method).toBe("post");
  });

  it("asks for the read token by the name Tinybird lists it under, and says how long it is kept", () => {
    renderForm();

    expect(screen.getByText(/named dashboard/)).toBeTruthy();
    expect(screen.getByText(/until you sign out.*12 hours/)).toBeTruthy();
  });
});
