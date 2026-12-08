import { type EventCondition, MAX_CONDITIONS, type MatchOperator } from "./event-match";
import { type FunnelStep, funnelStepsParam, MAX_FUNNEL_STEPS, MIN_FUNNEL_STEPS, parseFunnelSteps } from "./funnel-steps";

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

const appendStep = (draft: FunnelDraft, step: FunnelStep): FunnelDraft => {
  const count = conditionCount(step);
  return {
    steps: [...draft.steps, draftStep(step, draft.nextKey, keysFrom(draft.nextKey + 1, count))],
    nextKey: draft.nextKey + 1 + count,
  };
};

const draftFromSteps = (steps: readonly FunnelStep[]): FunnelDraft => steps.reduce(appendStep, { steps: [], nextKey: 0 });

const BLANK_STEP: FunnelStep = { path: "" };
const BLANK_STEPS: readonly FunnelStep[] = [BLANK_STEP, BLANK_STEP];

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

export type StepChange = Partial<Pick<DraftStep, "kind" | "path" | "event">>;
export type ConditionChange = Partial<Omit<DraftCondition, "key">>;

export const canAddStep = (draft: FunnelDraft): boolean => draft.steps.length < MAX_FUNNEL_STEPS;
export const canRemoveStep = (draft: FunnelDraft): boolean => draft.steps.length > MIN_FUNNEL_STEPS;
export const canAddCondition = (step: DraftStep | undefined): boolean => step !== undefined && step.conditions.length < MAX_CONDITIONS;
export const canRemoveCondition = (step: DraftStep | undefined): boolean => step !== undefined && step.conditions.length > 1;

export const addStep = (draft: FunnelDraft): FunnelDraft => (canAddStep(draft) ? appendStep(draft, BLANK_STEP) : draft);

export const removeStep = (draft: FunnelDraft, key: number): FunnelDraft =>
  canRemoveStep(draft) ? { ...draft, steps: draft.steps.filter((step) => step.key !== key) } : draft;

export const moveStep = (draft: FunnelDraft, key: number, offset: -1 | 1): FunnelDraft => {
  const from = draft.steps.findIndex((step) => step.key === key);
  const to = from + offset;
  const moving = draft.steps[from];
  const other = draft.steps[to];
  if (from < 0 || moving === undefined || other === undefined) return draft;
  return { ...draft, steps: draft.steps.map((step, index) => (index === from ? other : index === to ? moving : step)) };
};

const editStep = (draft: FunnelDraft, key: number, edit: (step: DraftStep) => DraftStep): FunnelDraft => ({
  ...draft,
  steps: draft.steps.map((step) => (step.key === key ? edit(step) : step)),
});

export const changeStep = (draft: FunnelDraft, key: number, change: StepChange): FunnelDraft =>
  editStep(draft, key, (step) => ({ ...step, ...change }));

export const addCondition = (draft: FunnelDraft, stepKey: number): FunnelDraft =>
  canAddCondition(draft.steps.find((step) => step.key === stepKey))
    ? {
        ...editStep(draft, stepKey, (step) => ({ ...step, conditions: [...step.conditions, blankCondition(draft.nextKey)] })),
        nextKey: draft.nextKey + 1,
      }
    : draft;

export const removeCondition = (draft: FunnelDraft, stepKey: number, conditionKey: number): FunnelDraft =>
  editStep(draft, stepKey, (step) =>
    canRemoveCondition(step) ? { ...step, conditions: step.conditions.filter((condition) => condition.key !== conditionKey) } : step,
  );

export const changeCondition = (draft: FunnelDraft, stepKey: number, conditionKey: number, change: ConditionChange): FunnelDraft =>
  editStep(draft, stepKey, (step) => ({
    ...step,
    conditions: step.conditions.map((condition) => (condition.key === conditionKey ? { ...condition, ...change } : condition)),
  }));
