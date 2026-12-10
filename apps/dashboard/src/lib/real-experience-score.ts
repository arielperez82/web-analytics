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

const isNumberOrNull = (value: unknown): value is number | null => value === null || typeof value === "number";

const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

const isScoreRow = (value: unknown): value is ScoreRow => {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.form_factor === "string" &&
    isNumberOrNull(row.score) &&
    isStringOrNull(row.band) &&
    isNumberOrNull(row.previous_score) &&
    isNumberOrNull(row.score_change) &&
    typeof row.weight_covered === "number" &&
    typeof row.measurements === "number" &&
    Array.isArray(row.missing_metrics) &&
    row.missing_metrics.every((metric) => typeof metric === "string")
  );
};

export const readScore = (rows: readonly unknown[] | undefined): ScoreRow | undefined =>
  (rows ?? []).filter(isScoreRow).find((row) => row.form_factor === "all");

const TONES = { good: "good", needs_improvement: "warn", poor: "bad" } as const;

const WORDS = { good: "good", needs_improvement: "needs improvement", poor: "poor" } as const;

export const bandTone = (band: string | null): "good" | "warn" | "bad" | undefined =>
  TONES[band as keyof typeof TONES];

export const bandWord = (band: string | null): string | undefined => WORDS[band as keyof typeof WORDS];

const listed = (metrics: readonly string[]): string =>
  metrics.length < 2 ? metrics.join("") : `${metrics.slice(0, -1).join(", ")} and ${metrics[metrics.length - 1]}`;

export const scoreNote = (row: ScoreRow): string | undefined => {
  if (row.measurements === 0) return "No web vitals were measured in this range.";
  if (row.missing_metrics.length === 0) return undefined;
  const missing = `Not measured: ${listed(row.missing_metrics)}.`;
  return row.score === null
    ? `Too few metrics were measured to score. ${missing}`
    : `Scored on the metrics that were measured. ${missing}`;
};
