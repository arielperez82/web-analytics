"use client";

import { readMetrics } from "@/lib/speed-score";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { SCORE_DIMENSIONS, ScoreBreakdown } from "./SpeedBreakdown";
import { DevicePanel, VitalsPanel } from "./SpeedMetrics";
import { ScoreByDevice, ScoreTrend } from "./SpeedScore";
import { vitalsScope } from "./vitals";

export const SpeedInsights = ({ params, comparison }: { params: QueryParams; comparison?: ComparisonParams }) => {
  const compared = vitalsScope(params, comparison);
  const plain = vitalsScope(params);
  const metrics = useEndpoint<unknown>("web_vitals_score_metrics", compared);
  const status = {
    loading: metrics.loading,
    refreshing: metrics.refreshing,
    error: metrics.error,
    unsupported: metrics.unsupported,
    stale: metrics.data !== undefined,
    empty: metrics.data?.length === 0,
    onRetry: metrics.retry,
  };
  const rows = readMetrics(metrics.data);
  return (
    <>
      <ScoreByDevice scope={compared} against={comparison?.compare} />
      <ScoreTrend params={params} />
      <VitalsPanel rows={rows} against={comparison?.compare} status={status} />
      <div className="grid">
        <DevicePanel rows={rows} status={{ ...status, error: undefined }} />
        {SCORE_DIMENSIONS.map((dimension) => (
          <ScoreBreakdown key={dimension.dimension} scope={plain} {...dimension} />
        ))}
      </div>
    </>
  );
};
