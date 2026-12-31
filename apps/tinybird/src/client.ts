/**
 * Tinybird Client
 *
 * Creates a typed client for querying Tinybird endpoints.
 * This can be imported from other packages in the monorepo.
 */

import { Tinybird } from "@tinybirdco/sdk";
import { fileURLToPath } from "url";
import { dirname } from "path";

// Datasources
import {
  analyticsEvents,
  analyticsEventsLanding,
  analyticsEventsRejected,
  analyticsPagesMv,
  analyticsSessionsMv,
  analyticsSourcesMv,
  tenantActionsMv,
  tenantDomainsMv,
  visitorStateHourlyMv,
} from "./datasources";

// Internal Pipes
import { analyticsHits, pageHits } from "./pipes";

// Materializations
import {
  analyticsEventsAccepted,
  analyticsEventsRejection,
  analyticsPages,
  analyticsSessions,
  analyticsSources,
  tenantActions,
  tenantDomains,
  visitorStateHourly,
} from "./materializations";

// Endpoints
import {
  campaigns,
  channels,
  conversions,
  conversionSummary,
  currentVisitors,
  visitorCounts,
  engagement,
  dailySeries,
  dailyEngagementSeries,
  hourlyEngagementSeries,
  hourlySeries,
  entryPages,
  exitPages,
  nextPages,
  previousPages,
  pathsToPage,
  pathsFromPage,
  funnel,
  conversionPaths,
  seenPagePaths,
  seenEventNames,
  conversionFlows,
  comparedWindow,
  domains,
  tenants,
  actions,
  rejectedEvents,
  topBrowsers,
  topDevices,
  topLocations,
  topPages,
  topSources,
  trend,
} from "./endpoints";

// Web Vitals
import {
  webVitalsEvents,
  webVitalsCurrent,
  webVitalsDistribution,
  webVitalsRoutes,
  webVitalsTimeseries,
} from "./web-vitals";
import { deployedFrom } from "./deployed-from";
import { webVitalsScore, webVitalsScoreBreakdown, webVitalsScoreMetrics, webVitalsScoreSeries } from "./web-vitals-score";

/**
 * All datasources defined in this project
 */
export const datasources = {
  analyticsEvents,
  analyticsEventsLanding,
  analyticsEventsRejected,
  analyticsPagesMv,
  analyticsSessionsMv,
  analyticsSourcesMv,
  tenantActionsMv,
  tenantDomainsMv,
  visitorStateHourlyMv,
};

/**
 * All pipes (internal + materializations + endpoints) defined in this project
 */
export const pipes = {
  // Internal pipes
  analyticsHits,
  // Materializations
  analyticsEventsAccepted,
  analyticsEventsRejection,
  analyticsPages,
  analyticsSessions,
  analyticsSources,
  tenantActions,
  tenantDomains,
  visitorStateHourly,
  // Endpoints
  pageHits,
  campaigns,
  channels,
  conversions,
  conversionSummary,
  currentVisitors,
  visitorCounts,
  engagement,
  dailySeries,
  dailyEngagementSeries,
  hourlyEngagementSeries,
  hourlySeries,
  entryPages,
  exitPages,
  nextPages,
  previousPages,
  pathsToPage,
  pathsFromPage,
  funnel,
  conversionPaths,
  seenPagePaths,
  seenEventNames,
  conversionFlows,
  comparedWindow,
  domains,
  tenants,
  actions,
  rejectedEvents,
  topBrowsers,
  topDevices,
  topLocations,
  topPages,
  topSources,
  trend,
  // Web vitals resources
  webVitalsEvents,
  webVitalsCurrent,
  webVitalsDistribution,
  webVitalsRoutes,
  webVitalsTimeseries,
  deployedFrom,
  webVitalsScoreMetrics,
  webVitalsScore,
  webVitalsScoreBreakdown,
  webVitalsScoreSeries,
};

// Derive configDir from import.meta.url for monorepo support
// This ensures tinybird.json is found regardless of where the app runs from
const __configDir = dirname(fileURLToPath(import.meta.url));

interface CreateAnalyticsClientOptions {
  token?: string;
  baseUrl?: string;
  devMode?: boolean;
}

/**
 * Create a Tinybird client with custom configuration
 */
export function createAnalyticsClient(options?: CreateAnalyticsClientOptions) {
  return new Tinybird({
    datasources,
    pipes,
    configDir: __configDir,
    baseUrl: options?.baseUrl ?? process.env.TINYBIRD_HOST,
    token: options?.token ?? process.env.TINYBIRD_TOKEN,
    devMode: options?.devMode ?? process.env.NODE_ENV === "development",
  });
}

/**
 * Type for the analytics client
 */
export type AnalyticsClient = ReturnType<typeof createAnalyticsClient>;

// Re-export types for convenience
export type {
  CampaignsParams,
  CampaignsOutput,
  ChannelsParams,
  ChannelsOutput,
  ConversionsParams,
  ConversionsOutput,
  ConversionSummaryParams,
  ConversionSummaryOutput,
  EntryPagesParams,
  EntryPagesOutput,
  ExitPagesParams,
  ExitPagesOutput,
  CurrentVisitorsParams,
  CurrentVisitorsOutput,
  DomainsParams,
  DomainsOutput,
  ActionsParams,
  ActionsOutput,
  VisitorCountsParams,
  VisitorCountsOutput,
  EngagementParams,
  EngagementOutput,
  DailySeriesParams,
  DailySeriesOutput,
  HourlySeriesParams,
  HourlySeriesOutput,
  TrendParams,
  TrendOutput,
  TopBrowsersParams,
  TopBrowsersOutput,
  TopDevicesParams,
  TopDevicesOutput,
  TopLocationsParams,
  TopLocationsOutput,
  TopPagesParams,
  TopPagesOutput,
  TopSourcesParams,
  TopSourcesOutput,
} from "./endpoints";

export type {
  WebVitalsCurrentParams,
  WebVitalsCurrentOutput,
  WebVitalsDistributionParams,
  WebVitalsDistributionOutput,
  WebVitalsRoutesParams,
  WebVitalsRoutesOutput,
  WebVitalsTimeseriesParams,
  WebVitalsTimeseriesOutput,
} from "./web-vitals";

export type { AnalyticsEventsRow } from "./datasources";
