"use client";

import { ConversionPathsReport } from "@/components/ConversionPathsReport";
import type { Goal } from "@/lib/goals";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const ConversionPathsView = ({ goals, goalErrors }: { goals: readonly Goal[]; goalErrors: readonly string[] }) => {
  const { state, update, params, comparison } = useDashboardState();
  return <ConversionPathsReport goals={goals} goalErrors={goalErrors} state={state} params={params} comparison={comparison} onChange={update} />;
};
