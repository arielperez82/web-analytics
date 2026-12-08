"use client";

import { type FormEvent, useState } from "react";

import { Button } from "@/ds/Button";
import type { DashboardState } from "@/lib/dashboard-state";
import { changeStep, checkDraft, type DraftStep, draftFromParam, type FunnelDraft, type StepChange, type StepKind } from "@/lib/funnel-draft";

import { Panel } from "./ui";

const KINDS: readonly { readonly kind: StepKind; readonly label: string }[] = [
  { kind: "path", label: "Page" },
  { kind: "event", label: "Event" },
  { kind: "events", label: "Event matching" },
];

const isKind = (value: string): value is StepKind => KINDS.some((entry) => entry.kind === value);

type StepFieldsProps = {
  readonly step: DraftStep;
  readonly number: number;
  readonly onChange: (change: StepChange) => void;
};

const StepFields = ({ step, number, onChange }: StepFieldsProps) => (
  <fieldset className="builder-step">
    <legend>Step {number}</legend>
    <label>
      Step type
      <select value={step.kind} onChange={(event) => isKind(event.target.value) && onChange({ kind: event.target.value })}>
        {KINDS.map(({ kind, label }) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
    </label>
    {step.kind === "path" && (
      <label>
        Page path
        <input value={step.path} placeholder="/pricing" spellCheck={false} onChange={(event) => onChange({ path: event.target.value })} />
      </label>
    )}
    {step.kind === "event" && (
      <label>
        Event name
        <input value={step.event} placeholder="signup" spellCheck={false} onChange={(event) => onChange({ event: event.target.value })} />
      </label>
    )}
  </fieldset>
);

type Seeded = { readonly from: string | undefined; readonly draft: FunnelDraft; readonly error?: string };

export const FunnelBuilder = ({ state, onChange }: { readonly state: DashboardState; readonly onChange: (next: DashboardState) => void }) => {
  const [seeded, setSeeded] = useState<Seeded>(() => ({ from: state.steps, draft: draftFromParam(state.steps) }));
  if (seeded.from !== state.steps) setSeeded({ from: state.steps, draft: draftFromParam(state.steps) });
  const { draft, error } = seeded;
  const edit = (next: FunnelDraft) => setSeeded({ from: seeded.from, draft: next });

  const show = (event: FormEvent) => {
    event.preventDefault();
    const checked = checkDraft(draft);
    if ("error" in checked) {
      setSeeded({ ...seeded, error: checked.error });
      return;
    }
    setSeeded({ from: checked.steps, draft });
    onChange({ ...state, steps: checked.steps });
  };

  return (
    <Panel title="Build the funnel" named>
      <form className="builder" onSubmit={show} noValidate>
        <ol className="builder-steps">
          {draft.steps.map((step, index) => (
            <li key={step.key}>
              <StepFields step={step} number={index + 1} onChange={(change) => edit(changeStep(draft, step.key, change))} />
            </li>
          ))}
        </ol>
        {error !== undefined && (
          <p className="error" role="alert">
            This funnel cannot be shown: {error}.
          </p>
        )}
        <div className="builder-actions">
          <Button type="submit">Show funnel</Button>
        </div>
      </form>
    </Panel>
  );
};
