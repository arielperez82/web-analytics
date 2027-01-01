import { ALLOWED_ENDPOINTS } from "@/lib/endpoint-proxy";
import type { FilterLookup } from "@/lib/report-filters";

const EVERY_FILTER = [
  "domain",
  "location",
  "device",
  "browser",
  "source",
  "channel",
  "campaign",
  "page",
  "include_bots",
  "from_at",
  "to_at",
  "goal_event",
  "goal_event_match",
  "goal_denominator",
];

/** A workspace whose every report takes every filter. */
export const upToDateWorkspace: FilterLookup = async () =>
  new Map(ALLOWED_ENDPOINTS.map((name) => [name, new Set(EVERY_FILTER)]));
