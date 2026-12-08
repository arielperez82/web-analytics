"use client";

import { type FormEvent, useEffect, useId, useState } from "react";

import { Button } from "@/ds/Button";
import type { DashboardState } from "@/lib/dashboard-state";
import {
  addStep,
  canAddStep,
  canRemoveStep,
  changeStep,
  checkDraft,
  type DraftStep,
  draftFromParam,
  type FunnelDraft,
  moveStep,
  removeStep,
  type StepChange,
  type StepKind,
} from "@/lib/funnel-draft";

import { Panel } from "./ui";

const KINDS: readonly { readonly kind: StepKind; readonly label: string }[] = [
  { kind: "path", label: "Page" },
  { kind: "event", label: "Event" },
  { kind: "events", label: "Event matching" },
];

const isKind = (value: string): value is StepKind => KINDS.some((entry) => entry.kind === value);

type Control = "kind" | "up" | "down";

type StepFieldsProps = {
  readonly step: DraftStep;
  readonly number: number;
  readonly count: number;
  readonly removable: boolean;
  readonly idOf: (key: number, control: Control) => string;
  readonly onChange: (change: StepChange) => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRemove: () => void;
};

const StepFields = ({ step, number, count, removable, idOf, onChange, onMove, onRemove }: StepFieldsProps) => (
  <fieldset className="builder-step">
    <legend>Step {number}</legend>
    <label>
      Step type
      <select
        id={idOf(step.key, "kind")}
        value={step.kind}
        onChange={(event) => isKind(event.target.value) && onChange({ kind: event.target.value })}
      >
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
    <div className="builder-step-actions">
      <Button id={idOf(step.key, "up")} label={`Move step ${number} up`} disabled={number === 1} onClick={() => onMove(-1)}>
        Up
      </Button>
      <Button id={idOf(step.key, "down")} label={`Move step ${number} down`} disabled={number === count} onClick={() => onMove(1)}>
        Down
      </Button>
      <Button label={`Remove step ${number}`} disabled={!removable} onClick={onRemove}>
        Remove
      </Button>
    </div>
  </fieldset>
);

type Seeded = { readonly from: string | undefined; readonly draft: FunnelDraft; readonly error?: string };
type Announced = { readonly message: string; readonly focus: string };

export const FunnelBuilder = ({ state, onChange }: { readonly state: DashboardState; readonly onChange: (next: DashboardState) => void }) => {
  const [seeded, setSeeded] = useState<Seeded>(() => ({ from: state.steps, draft: draftFromParam(state.steps) }));
  const [announced, setAnnounced] = useState<Announced>();
  const base = useId();
  const idOf = (key: number | "add", control?: Control) => `${base}-${String(key)}-${control ?? ""}`;
  useEffect(() => {
    if (announced !== undefined) document.getElementById(announced.focus)?.focus();
  }, [announced]);
  if (seeded.from !== state.steps) setSeeded({ from: state.steps, draft: draftFromParam(state.steps) });
  const { draft, error } = seeded;
  const count = draft.steps.length;
  const edit = (next: FunnelDraft, announce?: Announced) => {
    setSeeded({ from: seeded.from, draft: next });
    if (announce !== undefined) setAnnounced(announce);
  };

  const add = () => edit(addStep(draft), { message: `Step ${count + 1} added.`, focus: idOf(draft.nextKey, "kind") });
  const remove = (index: number, key: number) => {
    const next = removeStep(draft, key);
    const after = next.steps[index];
    edit(next, { message: `Step ${index + 1} removed.`, focus: after === undefined ? idOf("add") : idOf(after.key, "kind") });
  };
  const move = (index: number, key: number, offset: -1 | 1) => {
    const to = index + offset;
    const landsAtAnEnd = to === 0 || to === count - 1;
    const [sameWay, otherWay] = offset === -1 ? (["up", "down"] as const) : (["down", "up"] as const);
    edit(moveStep(draft, key, offset), {
      message: `Step ${index + 1} moved to step ${to + 1}.`,
      focus: idOf(key, landsAtAnEnd ? otherWay : sameWay),
    });
  };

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
              <StepFields
                step={step}
                number={index + 1}
                count={count}
                removable={canRemoveStep(draft)}
                idOf={idOf}
                onChange={(change) => edit(changeStep(draft, step.key, change))}
                onMove={(offset) => move(index, step.key, offset)}
                onRemove={() => remove(index, step.key)}
              />
            </li>
          ))}
        </ol>
        {error !== undefined && (
          <p className="error" role="alert">
            This funnel cannot be shown: {error}.
          </p>
        )}
        <span className="ds-sr" role="status">
          {announced?.message}
        </span>
        <div className="builder-actions">
          <Button id={idOf("add")} disabled={!canAddStep(draft)} onClick={add}>
            Add a step
          </Button>
          <Button type="submit">Show funnel</Button>
        </div>
      </form>
    </Panel>
  );
};
