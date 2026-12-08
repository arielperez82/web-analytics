export const MAX_CONDITIONS = 5;
export const MAX_VALUES = 10;
export const MAX_VALUE_LENGTH = 100;
export const MAX_MATCH_PARAM_LENGTH = 1000;

const OPERATORS = [
  { operator: "equals", wire: "equals", words: "is" },
  { operator: "startsWith", wire: "starts_with", words: "starts with" },
  { operator: "endsWith", wire: "ends_with", words: "ends with" },
  { operator: "contains", wire: "contains", words: "contains" },
  { operator: "glob", wire: "glob", words: "matches" },
] as const;

export type MatchOperator = (typeof OPERATORS)[number]["operator"];

export const MATCH_OPERATORS: readonly { readonly operator: MatchOperator; readonly words: string }[] = OPERATORS.map(
  ({ operator, words }) => ({ operator, words }),
);

export type EventCondition = {
  readonly operator: MatchOperator;
  readonly values: readonly string[];
  readonly not: boolean;
  readonly ignoreCase: boolean;
};

const PLAIN_VALUE = /^[\w.:-]+$/;
const GLOB_VALUE = /^[\w.:*?-]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const operatorNamed = (key: string) => OPERATORS.find((entry) => entry.operator === key);
const operatorWired = (wire: unknown) => OPERATORS.find((entry) => entry.wire === wire);

const checkValue = (operator: MatchOperator, value: unknown): string | undefined => {
  if (typeof value !== "string") return "every value must be text";
  if (value === "" || value.length > MAX_VALUE_LENGTH) return `every value must be 1 to ${MAX_VALUE_LENGTH} characters`;
  const allowed = operator === "glob" ? GLOB_VALUE : PLAIN_VALUE;
  return allowed.test(value)
    ? undefined
    : `values may use letters, digits, _ . : and -${operator === "glob" ? ", plus * and ? as wildcards" : ""}`;
};

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value.map((item: unknown) => item) : [value]);

const flag = (value: unknown, name: string): boolean | string =>
  value === undefined ? false : typeof value === "boolean" ? value : `${name} must be true or false`;

const build = (operator: MatchOperator, rawValues: unknown, not: unknown, ignoreCase: unknown): EventCondition | string => {
  const values = listOf(rawValues);
  if (values.length === 0 || values.length > MAX_VALUES) return `a condition takes 1 to ${MAX_VALUES} values`;
  const badValue = values.map((value) => checkValue(operator, value)).find((reason) => reason !== undefined);
  if (badValue !== undefined) return badValue;
  const negated = flag(not, "not");
  if (typeof negated === "string") return negated;
  const insensitive = flag(ignoreCase, "ignoreCase");
  if (typeof insensitive === "string") return insensitive;
  return { operator, values: values.filter((value): value is string => typeof value === "string"), not: negated, ignoreCase: insensitive };
};

const CONFIG_KEYS = [...OPERATORS.map((entry) => entry.operator), "not", "ignoreCase"];

const toCondition = (entry: unknown): EventCondition | string => {
  if (!isRecord(entry)) return "each condition must be an object";
  const unknownKey = Object.keys(entry).find((key) => !CONFIG_KEYS.includes(key));
  if (unknownKey !== undefined) return `unknown condition key ${unknownKey}`;
  const used = OPERATORS.filter((candidate) => entry[candidate.operator] !== undefined);
  const [only] = used;
  if (only === undefined || used.length > 1)
    return `each condition needs exactly one of ${OPERATORS.map((candidate) => candidate.operator).join(", ")}`;
  return build(only.operator, entry[only.operator], entry.not, entry.ignoreCase);
};

const toConditions = (entries: unknown, convert: (entry: unknown) => EventCondition | string): readonly EventCondition[] | string => {
  if (!Array.isArray(entries)) return "conditions must be a list";
  if (entries.length === 0 || entries.length > MAX_CONDITIONS) return `give 1 to ${MAX_CONDITIONS} conditions`;
  const results = listOf(entries).map(convert);
  const failure = results.find((result): result is string => typeof result === "string");
  return failure ?? results.filter((result): result is EventCondition => typeof result !== "string");
};

export const parseConditionList = (raw: unknown): readonly EventCondition[] | string => toConditions(raw, toCondition);

const WIRE_KEYS = ["op", "values", "not", "ignore_case"];

const fromWire = (entry: unknown): EventCondition | string => {
  if (!isRecord(entry)) return "each condition must be an object";
  const keys = Object.keys(entry);
  if (keys.length !== WIRE_KEYS.length || !WIRE_KEYS.every((key) => keys.includes(key)))
    return `each condition needs exactly ${WIRE_KEYS.join(", ")}`;
  const known = operatorWired(entry.op);
  if (known === undefined) return "unknown operator";
  if (typeof entry.not !== "boolean" || typeof entry.ignore_case !== "boolean") return "not and ignore_case must be true or false";
  return Array.isArray(entry.values)
    ? build(known.operator, entry.values, entry.not, entry.ignore_case)
    : "values must be a list";
};

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export const parseWireConditions = (raw: unknown): readonly EventCondition[] | string => toConditions(raw, fromWire);

export const parseEventMatchParam = (raw: string): readonly EventCondition[] | string =>
  raw.length > MAX_MATCH_PARAM_LENGTH
    ? `the match is limited to ${MAX_MATCH_PARAM_LENGTH} characters`
    : parseWireConditions(parseJson(raw));

export const eventMatchParam = (conditions: readonly EventCondition[]): string =>
  JSON.stringify(
    conditions.map(({ operator, values, not, ignoreCase }) => ({
      op: operatorNamed(operator)?.wire,
      values,
      not,
      ignore_case: ignoreCase,
    })),
  );

const describeCondition = ({ operator, values, not, ignoreCase }: EventCondition): string =>
  `${not ? "not " : ""}${operatorNamed(operator)?.words} ${values.join(" or ")}${ignoreCase ? " (any case)" : ""}`;

export const describeEventConditions = (conditions: readonly EventCondition[]): string =>
  conditions.map(describeCondition).join(", and ");
