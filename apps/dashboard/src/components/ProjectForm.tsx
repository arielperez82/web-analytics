"use client";

import { type FormEvent, useState } from "react";

import { Button } from "@/ds/Button";
import { isRecord } from "@/lib/json";
import { MAX_NAME_LENGTH } from "@/lib/projects";

const FAILED = "The project could not be added. Try again.";

const send = async (fields: Readonly<Record<string, FormDataEntryValue>>): Promise<{ readonly id: string } | { readonly error: string }> => {
  try {
    const response = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    const body: unknown = await response.json();
    if (!isRecord(body)) return { error: FAILED };
    if (response.ok && typeof body.id === "string") return { id: body.id };
    return { error: typeof body.error === "string" ? body.error : FAILED };
  } catch {
    return { error: FAILED };
  }
};

type ProjectFormProps = { readonly open?: (url: string) => void };

export const ProjectForm = ({ open = (url) => window.location.assign(url) }: ProjectFormProps) => {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setSending(true);
    setError(undefined);
    const result = await send(fields);
    if ("id" in result) {
      open(`/?project=${result.id}`);
      return;
    }
    setSending(false);
    setError(result.error);
  };
  return (
    <form className="project-form" method="post" onSubmit={(event) => void submit(event)}>
      <label>
        Name
        <input name="name" required maxLength={MAX_NAME_LENGTH} autoComplete="off" />
      </label>
      <label>
        API address
        <input name="host" required type="url" placeholder="https://api.us-east.aws.tinybird.co" autoComplete="off" spellCheck={false} />
      </label>
      <label>
        Read token
        <input name="token" className="masked" required type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="token-help" />
      </label>
      <p id="token-help" className="muted">
        In Tinybird, open Tokens and copy the one named dashboard. It can read the reports and change nothing.
      </p>
      {error !== undefined && <p role="alert">{error}</p>}
      <Button type="submit">{sending ? "Checking…" : "Add project"}</Button>
      <p className="muted">It is kept only in this browser, encrypted, until you sign out or for 12 hours.</p>
    </form>
  );
};
