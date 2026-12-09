export const METRICS = ["sessions", "known", "anonymous", "pageviews"] as const;

export type Metric = (typeof METRICS)[number];

export const PAGE_TRENDS = ["exit_rate", "entry_rate", "landing_share"] as const;

export const TRENDS = [...METRICS, "bounce_rate", "avg_session", ...PAGE_TRENDS] as const;

export type Trend = (typeof TRENDS)[number];
