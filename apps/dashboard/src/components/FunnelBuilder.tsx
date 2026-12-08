"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";

import { Button } from "@/ds/Button";
import { ComboBox } from "@/ds/ComboBox";
import type { DashboardState } from "@/lib/dashboard-state";
import { MATCH_OPERATORS, type MatchOperator } from "@/lib/event-match";
import {
  addCondition,
  addStep,
  canAddCondition,
  canAddStep,
  canRemoveCondition,
  canRemoveStep,
  changeCondition,
  changeStep,
  checkDraft,
  type ConditionChange,
  type DraftCondition,
  type DraftStep,
  draftFromParam,
  type FunnelDraft,
  moveStep,
  removeCondition,
  removeStep,
  type StepChange,
  type StepKind,
} from "@/lib/funnel-draft";
import { useDebounced } from "@/lib/use-debounced";
import { useEndpoint } from "@/lib/use-endpoint";

import { Panel, type Row } from "./ui";

export type SuggestionScope = { readonly tenant_id?: string; readonly domain?: string };

const SUGGESTION_PAUSE_MS = 250;

type SuggestedFieldProps = {
  readonly endpoint: "seen_page_paths" | "seen_event_names";
  readonly column: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly scope: SuggestionScope;
  readonly onChange: (value: string) => void;
};

const SuggestedField = ({ endpoint, column, label, value, placeholder, scope, onChange }: SuggestedFieldProps) => {
  const [used, setUsed] = useState(false);
  const search = useDebounced(value, SUGGESTION_PAUSE_MS);
  const { data } = useEndpoint<Row>(endpoint, { ...scope, search: search === "" ? undefined : search }, used);
  return (
    <ComboBox
      className="builder-field builder-grow"
      label={label}
      value={value}
      placeholder={placeholder}
      suggestions={(data ?? []).map((row) => String(row[column] ?? ""))}
      onChange={onChange}
      onFocus={() => setUsed(true)}
    />
  );
};

const KINDS: readonly { readonly kind: StepKind; readonly label: string }[] = [
  { kind: "path", label: "Page" },
  { kind: "event", label: "Event" },
  { kind: "events", label: "Event matching" },
];

const isKind = (value: string): value is StepKind => KINDS.some((entry) => entry.kind === value);

const isOperator = (value: string): value is MatchOperator => MATCH_OPERATORS.some((entry) => entry.operator === value);

type Control = "kind" | "up" | "down" | "operator" | "values" | "add-condition";

type IdOf = (key: number, control: Control) => string;

const Field = ({ id, label, grow = false, children }: { readonly id: string; readonly label: string; readonly grow?: boolean; readonly children: ReactNode }) => (
  <div className={grow ? "builder-field builder-grow" : "builder-field"}>
    <label htmlFor={id}>{label}</label>
    {children}
  </div>
);

type ConditionFieldsProps = {
  readonly condition: DraftCondition;
  readonly number: number;
  readonly removable: boolean;
  readonly idOf: IdOf;
  readonly onChange: (change: ConditionChange) => void;
  readonly onRemove: () => void;
};

const ConditionFields = ({ condition, number, removable, idOf, onChange, onRemove }: ConditionFieldsProps) => (
  <fieldset className="builder-condition">
    <legend>Condition {number}</legend>
    <label className="builder-check">
      <input type="checkbox" checked={condition.not} onChange={(event) => onChange({ not: event.target.checked })} />
      Not
    </label>
    <Field id={idOf(condition.key, "operator")} label="Match">
      <select
        id={idOf(condition.key, "operator")}
        value={condition.operator}
        onChange={(event) => isOperator(event.target.value) && onChange({ operator: event.target.value })}
      >
        {MATCH_OPERATORS.map(({ operator, words }) => (
          <option key={operator} value={operator}>
            {words}
          </option>
        ))}
      </select>
    </Field>
    <Field id={idOf(condition.key, "values")} label="Values" grow>
      <input
        id={idOf(condition.key, "values")}
        value={condition.values}
        placeholder="signup_, register_"
        spellCheck={false}
        onChange={(event) => onChange({ values: event.target.value })}
      />
    </Field>
    <label className="builder-check">
      <input type="checkbox" checked={condition.ignoreCase} onChange={(event) => onChange({ ignoreCase: event.target.checked })} />
      Any case
    </label>
    <Button label={`Remove condition ${number}`} disabled={!removable} onClick={onRemove}>
      Remove
    </Button>
  </fieldset>
);

type ConditionsProps = {
  readonly step: DraftStep;
  readonly idOf: IdOf;
  readonly onAdd: () => void;
  readonly onChange: (key: number, change: ConditionChange) => void;
  readonly onRemove: (key: number) => void;
};

const Conditions = ({ step, idOf, onAdd, onChange, onRemove }: ConditionsProps) => (
  <div className="builder-conditions">
    <p className="hint">An event counts when its name meets every condition. Separate several values with commas.</p>
    {step.conditions.map((condition, index) => (
      <ConditionFields
        key={condition.key}
        condition={condition}
        number={index + 1}
        removable={canRemoveCondition(step)}
        idOf={idOf}
        onChange={(change) => onChange(condition.key, change)}
        onRemove={() => onRemove(condition.key)}
      />
    ))}
    <Button id={idOf(step.key, "add-condition")} disabled={!canAddCondition(step)} onClick={onAdd}>
      Add a condition
    </Button>
  </div>
);

type StepFieldsProps = {
  readonly step: DraftStep;
  readonly number: number;
  readonly count: number;
  readonly removable: boolean;
  readonly idOf: IdOf;
  readonly scope: SuggestionScope;
  readonly onChange: (change: StepChange) => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly conditions: Omit<ConditionsProps, "step" | "idOf">;
};

const StepFields = ({ step, number, count, removable, idOf, scope, onChange, onMove, onRemove, conditions }: StepFieldsProps) => (
  <fieldset className="builder-step">
    <legend>Step {number}</legend>
    <Field id={idOf(step.key, "kind")} label="Step type">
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
    </Field>
    {step.kind === "path" && (
      <SuggestedField
        endpoint="seen_page_paths"
        column="pathname"
        label="Page path"
        value={step.path}
        placeholder="/pricing"
        scope={scope}
        onChange={(path) => onChange({ path })}
      />
    )}
    {step.kind === "event" && (
      <SuggestedField
        endpoint="seen_event_names"
        column="event"
        label="Event name"
        value={step.event}
        placeholder="signup"
        scope={scope}
        onChange={(event) => onChange({ event })}
      />
    )}
    {step.kind === "events" && <Conditions step={step} idOf={idOf} {...conditions} />}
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

type Seeded = {
  readonly seen: string | undefined;
  readonly written?: string;
  readonly draft: FunnelDraft;
  readonly error?: string;
};

const seed = (steps: string | undefined): Seeded => ({ seen: steps, draft: draftFromParam(steps) });

const follow = (seeded: Seeded, steps: string | undefined): Seeded =>
  steps === seeded.written ? { seen: steps, draft: seeded.draft, error: seeded.error } : seed(steps);
type Announced = { readonly message: string; readonly focus: string };

type FunnelBuilderProps = {
  readonly state: DashboardState;
  readonly scope: SuggestionScope;
  readonly onChange: (next: DashboardState) => void;
};

export const FunnelBuilder = ({ state, scope, onChange }: FunnelBuilderProps) => {
  const [seeded, setSeeded] = useState<Seeded>(() => seed(state.steps));
  const [announced, setAnnounced] = useState<Announced>();
  const base = useId();
  const idOf = (key: number | "add", control?: Control) => `${base}-${String(key)}-${control ?? ""}`;
  useEffect(() => {
    if (announced !== undefined) document.getElementById(announced.focus)?.focus();
  }, [announced]);
  if (seeded.seen !== state.steps) setSeeded(follow(seeded, state.steps));
  const { draft, error } = seeded;
  const count = draft.steps.length;
  const edit = (next: FunnelDraft, announce?: Announced) => {
    setSeeded({ seen: seeded.seen, written: seeded.written, draft: next });
    if (announce !== undefined) setAnnounced(announce);
  };

  const add = () => {
    const next = addStep(draft);
    edit(next, { message: `Step ${count + 1} added.`, focus: idOf(next.steps.at(-1)?.key ?? "add", "kind") });
  };
  const addConditionTo = (stepKey: number) => {
    const next = addCondition(draft, stepKey);
    const added = next.steps.find((step) => step.key === stepKey)?.conditions.at(-1);
    edit(next, { message: "Condition added.", focus: added === undefined ? idOf(stepKey, "add-condition") : idOf(added.key, "operator") });
  };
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
    setSeeded({ seen: seeded.seen, written: checked.steps, draft });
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
                scope={scope}
                onChange={(change) => edit(changeStep(draft, step.key, change))}
                onMove={(offset) => move(index, step.key, offset)}
                onRemove={() => remove(index, step.key)}
                conditions={{
                  onAdd: () => addConditionTo(step.key),
                  onChange: (key, change) => edit(changeCondition(draft, step.key, key, change)),
                  onRemove: (key) =>
                    edit(removeCondition(draft, step.key, key), { message: "Condition removed.", focus: idOf(step.key, "add-condition") }),
                }}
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
