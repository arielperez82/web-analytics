export type ScoreRow = {
  readonly form_factor: string;
  readonly score: number | null;
  readonly band: string | null;
  readonly previous_score: number | null;
  readonly score_change: number | null;
  readonly weight_covered: number;
  readonly missing_metrics: readonly string[];
  readonly measurements: number;
};

const KINDS = {
  string: (value: unknown): boolean => typeof value === "string",
  number: (value: unknown): boolean => typeof value === "number",
  stringOrNull: (value: unknown): boolean => value === null || typeof value === "string",
  numberOrNull: (value: unknown): boolean => value === null || typeof value === "number",
  strings: (value: unknown): boolean => Array.isArray(value) && value.every((item) => typeof item === "string"),
} as const;

type Shape = Readonly<Record<string, keyof typeof KINDS>>;

const matches = (value: unknown, shape: Shape): boolean =>
  typeof value === "object" &&
  value !== null &&
  Object.entries(shape).every(([key, kind]) => KINDS[kind]((value as Record<string, unknown>)[key]));

const SCORE_SHAPE: Shape = {
  form_factor: "string",
  score: "numberOrNull",
  band: "stringOrNull",
  previous_score: "numberOrNull",
  score_change: "numberOrNull",
  weight_covered: "number",
  missing_metrics: "strings",
  measurements: "number",
};

const isScoreRow = (value: unknown): value is ScoreRow => matches(value, SCORE_SHAPE);

export type MetricRow = {
  readonly form_factor: string;
  readonly metric_name: string;
  readonly weight: number;
  readonly units: string;
  readonly measurements: number;
  readonly p75: number;
  readonly score: number;
  readonly band: string;
  readonly good_percent: number;
  readonly needs_improvement_percent: number;
  readonly poor_percent: number;
  readonly previous_p75: number | null;
  readonly p75_change: number | null;
  readonly p75_change_percent: number | null;
  readonly previous_score: number | null;
  readonly score_change: number | null;
};

const METRIC_SHAPE: Shape = {
  form_factor: "string",
  metric_name: "string",
  weight: "number",
  units: "string",
  measurements: "number",
  p75: "number",
  score: "number",
  band: "string",
  good_percent: "number",
  needs_improvement_percent: "number",
  poor_percent: "number",
  previous_p75: "numberOrNull",
  p75_change: "numberOrNull",
  p75_change_percent: "numberOrNull",
  previous_score: "numberOrNull",
  score_change: "numberOrNull",
};

const isMetricRow = (value: unknown): value is MetricRow => matches(value, METRIC_SHAPE);

export const readMetrics = (rows: readonly unknown[] | undefined): readonly MetricRow[] => (rows ?? []).filter(isMetricRow);

export type BreakdownRow = {
  readonly label: string;
  readonly score: number | null;
  readonly band: string | null;
  readonly weight_covered: number;
  readonly missing_metrics: readonly string[];
  readonly measurements: number;
};

const BREAKDOWN_SHAPE: Shape = {
  label: "string",
  score: "numberOrNull",
  band: "stringOrNull",
  weight_covered: "number",
  missing_metrics: "strings",
  measurements: "number",
};

const isBreakdownRow = (value: unknown): value is BreakdownRow => matches(value, BREAKDOWN_SHAPE);

export const readBreakdown = (rows: readonly unknown[] | undefined): readonly BreakdownRow[] => (rows ?? []).filter(isBreakdownRow);

export const readSeries = readBreakdown;

export const readScores = (rows: readonly unknown[] | undefined): readonly ScoreRow[] => (rows ?? []).filter(isScoreRow);

export const readScore = (rows: readonly unknown[] | undefined): ScoreRow | undefined =>
  readScores(rows).find((row) => row.form_factor === "all");

const TONES = { good: "good", needs_improvement: "warn", poor: "bad" } as const;

const WORDS = { good: "good", needs_improvement: "needs improvement", poor: "poor" } as const;

export const bandTone = (band: string | null): "good" | "warn" | "bad" | undefined =>
  TONES[band as keyof typeof TONES];

export const bandWord = (band: string | null): string | undefined => WORDS[band as keyof typeof WORDS];

const listed = (metrics: readonly string[]): string =>
  metrics.length < 2 ? metrics.join("") : `${metrics.slice(0, -1).join(", ")} and ${metrics[metrics.length - 1]}`;

export const SPEED_SCORE_EXPLANATION =
  "Scored 0 to 100 from real visitors' LCP, INP, CLS, FCP and TTFB at the 75th percentile, on Lighthouse's scoring curves. 90 and up is good, 50 to 89 needs improvement, below 50 poor.";

export const scoreNote = (row: ScoreRow): string | undefined => {
  if (row.measurements === 0) return "No web vitals were measured in this range.";
  if (row.missing_metrics.length === 0) return undefined;
  const missing = `Not measured: ${listed(row.missing_metrics)}.`;
  return row.score === null
    ? `Too few metrics were measured to score. ${missing}`
    : `Scored on the metrics that were measured. ${missing}`;
};
