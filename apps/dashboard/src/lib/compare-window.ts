import { shifted } from "./time-range";

export const COMPARE_CHOICES = ["previous_period", "previous_week", "previous_month", "previous_year"] as const;

export type CompareChoice = (typeof COMPARE_CHOICES)[number];

export const COMPARE_PARAMS: readonly string[] = ["compare_from", "compare_to", "compare_from_at", "compare_to_at"];

export const isCompareChoice = (value: string): value is CompareChoice =>
  COMPARE_CHOICES.some((choice) => choice === value);

const PLAIN_DAY = /^(\d{4})-\d{2}-\d{2}$/;

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-](\d{2}):(\d{2}))$/;

const LAST_HOUR = 23;
const LAST_MINUTE = 59;

export const isDay = (value: string | undefined): value is string => {
  if (value === undefined) return false;
  const year = PLAIN_DAY.exec(value)?.[1];
  return year !== undefined && Number(year) >= 1 && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && shifted(value, 0) === value;
};

const fieldsOf = (value: string): { readonly day: string; readonly numbers: readonly number[] } | undefined => {
  const match = ISO_INSTANT.exec(value);
  if (match === null) return undefined;
  const [, day = "", hour = "", minute = "", second = "", , offsetHour = "00", offsetMinute = "00"] = match;
  return { day, numbers: [hour, minute, second, offsetHour, offsetMinute].map(Number) };
};

export const isValidInstant = (value: string | undefined): value is string => {
  const fields = value === undefined ? undefined : fieldsOf(value);
  if (fields === undefined) return false;
  const [hour = 0, minute = 0, second = 0, offsetHour = 0, offsetMinute = 0] = fields.numbers;
  return (
    isDay(fields.day) &&
    hour <= LAST_HOUR &&
    minute <= LAST_MINUTE &&
    second <= LAST_MINUTE &&
    offsetHour <= LAST_HOUR &&
    offsetMinute <= LAST_MINUTE
  );
};
