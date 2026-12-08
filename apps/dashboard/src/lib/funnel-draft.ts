import type { EventCondition, MatchOperator } from "./event-match";
import { type FunnelStep, funnelStepsParam, parseFunnelSteps } from "./funnel-steps";

export type StepKind = "path" | "event" | "events";

export type DraftCondition = {
  readonly key: number;
  readonly operator: MatchOperator;
  readonly values: string;
  readonly not: boolean;
  readonly ignoreCase: boolean;
};

export type DraftStep = {
  readonly key: number;
  readonly kind: StepKind;
  readonly path: string;
  readonly event: string;
  readonly conditions: readonly DraftCondition[];
};

export type FunnelDraft = {
  readonly steps: readonly DraftStep[];
  readonly nextKey: number;
};

export type CheckedDraft = { readonly steps: string } | { readonly error: string };

const VALUE_SEPARATOR = ", ";

const blankCondition = (key: number): DraftCondition => ({ key, operator: "equals", values: "", not: false, ignoreCase: false });

const draftCondition = ({ operator, values, not, ignoreCase }: EventCondition, key: number): DraftCondition => ({
  key,
  operator,
  values: values.join(VALUE_SEPARATOR),
  not,
  ignoreCase,
});

const kindOf = (step: FunnelStep): StepKind => ("path" in step ? "path" : "event" in step ? "event" : "events");

const draftStep = (step: FunnelStep, key: number, conditionKeys: readonly number[]): DraftStep => ({
  key,
  kind: kindOf(step),
  path: "path" in step ? step.path : "",
  event: "event" in step ? step.event : "",
  conditions:
    "events" in step
      ? step.events.map((condition, index) => draftCondition(condition, conditionKeys[index] ?? key))
      : [blankCondition(conditionKeys[0] ?? key)],
});

const conditionCount = (step: FunnelStep): number => ("events" in step ? step.events.length : 1);

const keysFrom = (start: number, count: number): readonly number[] => Array.from({ length: count }, (_, index) => start + index);

const draftFromSteps = (steps: readonly FunnelStep[]): FunnelDraft =>
  steps.reduce<FunnelDraft>(
    (draft, step) => {
      const count = conditionCount(step);
      const keys = keysFrom(draft.nextKey + 1, count);
      return { steps: [...draft.steps, draftStep(step, draft.nextKey, keys)], nextKey: draft.nextKey + 1 + count };
    },
    { steps: [], nextKey: 0 },
  );

const BLANK_STEPS: readonly FunnelStep[] = [{ path: "" }, { path: "" }];

export const draftFromParam = (raw: string | undefined): FunnelDraft => {
  const steps = raw === undefined ? undefined : parseFunnelSteps(raw);
  return draftFromSteps(steps === undefined || typeof steps === "string" ? BLANK_STEPS : steps);
};

const splitValues = (values: string): readonly string[] =>
  values
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");

const stepFromDraft = ({ kind, path, event, conditions }: DraftStep): FunnelStep => {
  if (kind === "path") return { path: path.trim() };
  if (kind === "event") return { event: event.trim() };
  return { events: conditions.map(({ operator, values, not, ignoreCase }) => ({ operator, values: splitValues(values), not, ignoreCase })) };
};

export const checkDraft = (draft: FunnelDraft): CheckedDraft => {
  const param = funnelStepsParam(draft.steps.map(stepFromDraft));
  const parsed = parseFunnelSteps(param);
  return typeof parsed === "string" ? { error: parsed } : { steps: funnelStepsParam(parsed) };
};
