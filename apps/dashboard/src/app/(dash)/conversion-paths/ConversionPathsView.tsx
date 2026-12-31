"use client";

import { ConversionPathsReport } from "@/components/ConversionPathsReport";
import { useProject } from "@/lib/project-scope";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const ConversionPathsView = () => {
  const { goals, goalErrors } = useProject();
  const { state, update, params, comparison } = useDashboardState();
  return <ConversionPathsReport goals={goals} goalErrors={goalErrors} state={state} params={params} comparison={comparison} onChange={update} />;
};
