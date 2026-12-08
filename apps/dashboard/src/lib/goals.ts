import { characterCount } from "./characters";
import { describeEventConditions, eventMatchParam, type EventCondition, MAX_MATCH_PARAM_LENGTH, parseConditionList } from "./event-match";

export const DENOMINATORS = ["session", "visitor", "page_view", "none"] as const;
export type Denominator = (typeof DENOMINATORS)[number];
export const DEFAULT_DENOMINATOR: Denominator = "session";

export const isDenominator = (value: unknown): value is Denominator =>
  DENOMINATORS.some((denominator) => denominator === value);

type Counted = { readonly denominator?: Denominator };
export type PathGoal = Counted & { readonly name: string; readonly path: string };
export type EventGoal = Counted & { readonly name: string; readonly event: string };
export type EventMatchGoal = Counted & { readonly name: string; readonly events: readonly EventCondition[] };
export type Goal = PathGoal | EventGoal | EventMatchGoal;

export const isEventGoal = (goal: Goal): goal is EventGoal => "event" in goal;
export const isEventMatchGoal = (goal: Goal): goal is EventMatchGoal => "events" in goal;

export const denominatorOf = (goal: Goal): Denominator => goal.denominator ?? DEFAULT_DENOMINATOR;

export type GoalDescription = {
  readonly query: Readonly<Record<string, string>>;
  readonly label: string;
  readonly key: string;
};

const denominatorQuery = (goal: Goal): Readonly<Record<string, string>> =>
  goal.denominator === undefined ? {} : { goal_denominator: goal.denominator };

export const describeGoal = (goal: Goal): GoalDescription => {
  if (isEventGoal(goal))
    return { query: { goal_event: goal.event, ...denominatorQuery(goal) }, label: goal.event, key: `event:${goal.event}:${denominatorOf(goal)}:${goal.name}` };
  if (isEventMatchGoal(goal)) {
    const match = eventMatchParam(goal.events);
    return {
      query: { goal_event_match: match, ...denominatorQuery(goal) },
      label: describeEventConditions(goal.events),
      key: `match:${match}:${denominatorOf(goal)}:${goal.name}`,
    };
  }
  return { query: { goal_path: goal.path, ...denominatorQuery(goal) }, label: goal.path, key: `path:${goal.path}:${denominatorOf(goal)}:${goal.name}` };
};

export type ParsedGoals = {
  readonly goals: readonly Goal[];
  readonly errors: readonly string[];
};

const MAX_GOALS = 10;
const MAX_PATH_LENGTH = 200;
export const MAX_GOAL_NAME_LENGTH = 60;
const MAX_EVENT_LENGTH = 100;
const EVENT_NAME = /^[\w.:-]+$/;
const FORBIDDEN_PATH_CHARACTERS = /[%?#]/;

export const isValidGoalPath = (path: string): boolean =>
  path.startsWith("/") &&
  characterCount(path) <= MAX_PATH_LENGTH &&
  !FORBIDDEN_PATH_CHARACTERS.test(path);

export const isValidGoalEvent = (event: string): boolean =>
  event.length <= MAX_EVENT_LENGTH && EVENT_NAME.test(event);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toMatchGoal = (name: string, label: string, events: unknown): EventMatchGoal | string => {
  const conditions = parseConditionList(events);
  if (typeof conditions === "string") return `${label} has invalid events: ${conditions}`;
  return eventMatchParam(conditions).length > MAX_MATCH_PARAM_LENGTH
    ? `${label} has events that are too long: at most ${MAX_MATCH_PARAM_LENGTH} characters once sent`
    : { name, events: conditions };
};

const toBaseGoal = (entry: unknown, index: number): Goal | string => {
  if (!isRecord(entry)) return `Goal ${index + 1} is not an object`;
  const { name, path, event, events } = entry;
  const label = typeof name === "string" && name ? name : `Goal ${index + 1}`;
  if (typeof name !== "string" || !name.trim() || name.length > MAX_GOAL_NAME_LENGTH)
    return `${label} needs a name of 1 to ${MAX_GOAL_NAME_LENGTH} characters`;
  if ("eventPattern" in entry) return `${label} has an eventPattern, which was removed; use events`;
  if ([path, event, events].filter((value) => value !== undefined).length > 1)
    return `${label} needs one of a path, an event or events, not several`;
  if (events !== undefined) return toMatchGoal(name, label, events);
  if (event !== undefined)
    return typeof event === "string" && isValidGoalEvent(event)
      ? { name, event }
      : `${label} needs an event of 1 to ${MAX_EVENT_LENGTH} letters, digits, _ . : or -`;
  if (typeof path !== "string" || !isValidGoalPath(path))
    return `${label} needs a path starting with / and without %, ? or #, or an event`;
  return { name, path };
};

const toGoal = (entry: unknown, index: number): Goal | string => {
  const goal = toBaseGoal(entry, index);
  if (typeof goal === "string" || !isRecord(entry) || entry.denominator === undefined) return goal;
  return isDenominator(entry.denominator)
    ? { ...goal, denominator: entry.denominator }
    : `${goal.name} needs a denominator of ${DENOMINATORS.slice(0, -1).join(", ")} or ${DENOMINATORS[DENOMINATORS.length - 1]}`;
};

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
};

export const parseGoals = (raw: string | undefined): ParsedGoals => {
  if (!raw?.trim()) return { goals: [], errors: [] };
  const parsed = parseJson(raw);
  if (parsed === undefined)
    return { goals: [], errors: ["DASHBOARD_GOALS is not valid JSON"] };
  if (!Array.isArray(parsed))
    return { goals: [], errors: ["DASHBOARD_GOALS must be a JSON array"] };
  const results = parsed.map(toGoal);
  const valid = results.filter((result): result is Goal => typeof result !== "string");
  const invalid = results.filter((result): result is string => typeof result === "string");
  const overflow =
    valid.length > MAX_GOALS
      ? [`DASHBOARD_GOALS allows at most ${MAX_GOALS} goals; the rest were ignored`]
      : [];
  return { goals: valid.slice(0, MAX_GOALS), errors: [...invalid, ...overflow] };
};
