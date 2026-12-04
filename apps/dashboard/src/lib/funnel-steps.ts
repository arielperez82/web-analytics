import { characterCount } from "./characters";
import { describeEventConditions, type EventCondition, eventMatchParam, parseWireConditions } from "./event-match";
import { isValidGoalEvent, isValidGoalPath } from "./goals";

export const MIN_FUNNEL_STEPS = 2;
export const MAX_FUNNEL_STEPS = 8;
export const MAX_STEPS_PARAM_LENGTH = 4000;

export type PathStep = { readonly path: string };
export type EventStep = { readonly event: string };
export type EventMatchStep = { readonly events: readonly EventCondition[] };
export type FunnelStep = PathStep | EventStep | EventMatchStep;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

const toStep = (entry: unknown, index: number): FunnelStep | string => {
  const label = `Step ${index + 1}`;
  if (!isRecord(entry)) return `${label} is not an object`;
  const keys = Object.keys(entry);
  if (keys.length !== 1) return `${label} needs exactly one of path, event or events`;
  const { path, event, events } = entry;
  if (keys[0] === "path")
    return typeof path === "string" && isValidGoalPath(path) ? { path } : `${label} needs a path starting with / and without % ? or #`;
  if (keys[0] === "event")
    return typeof event === "string" && isValidGoalEvent(event) ? { event } : `${label} needs an event name of letters, digits, _ . : and -`;
  if (keys[0] !== "events") return `${label} needs exactly one of path, event or events`;
  const conditions = parseWireConditions(events);
  return typeof conditions === "string" ? `${label} has invalid events: ${conditions}` : { events: conditions };
};

const pathKey = (path: string): string => path.replace(/\/+$/, "") || "/";

const conditionKey = ({ operator, values, not, ignoreCase }: EventCondition): string =>
  JSON.stringify([operator, values.toSorted(), not, ignoreCase]);

const stepKey = (step: FunnelStep): string => {
  if ("path" in step) return `path:${pathKey(step.path)}`;
  if ("event" in step) return `event:${step.event}`;
  return `events:${JSON.stringify(step.events.map(conditionKey).toSorted())}`;
};

const repeatsPrevious = (steps: readonly FunnelStep[]): boolean => {
  const keys = steps.map(stepKey);
  return keys.slice(1).some((key, index) => key === keys[index]);
};

export const parseFunnelSteps = (raw: string): readonly FunnelStep[] | string => {
  if (characterCount(raw) > MAX_STEPS_PARAM_LENGTH) return `steps are limited to ${MAX_STEPS_PARAM_LENGTH} characters`;
  const entries = parseJson(raw);
  if (!Array.isArray(entries)) return "steps must be a list";
  if (entries.length < MIN_FUNNEL_STEPS || entries.length > MAX_FUNNEL_STEPS)
    return `give ${MIN_FUNNEL_STEPS} to ${MAX_FUNNEL_STEPS} steps`;
  const results = entries.map((entry: unknown, index) => toStep(entry, index));
  const failure = results.find((result): result is string => typeof result === "string");
  if (failure !== undefined) return failure;
  const steps = results.filter((result): result is FunnelStep => typeof result !== "string");
  return repeatsPrevious(steps) ? "a step may not repeat the step right before it" : steps;
};

const toWire = (step: FunnelStep): unknown => ("events" in step ? { events: JSON.parse(eventMatchParam(step.events)) as unknown } : step);

export const funnelStepsParam = (steps: readonly FunnelStep[]): string => JSON.stringify(steps.map(toWire));

export const describeFunnelStep = (step: FunnelStep): string => {
  if ("path" in step) return step.path;
  if ("event" in step) return step.event;
  return describeEventConditions(step.events);
};
