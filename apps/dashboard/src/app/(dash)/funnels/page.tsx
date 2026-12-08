"use client";

import { FunnelReport } from "@/components/FunnelReport";
import { useDashboardState } from "@/lib/use-dashboard-state";

const Page = () => {
  const { state, update, params, comparison } = useDashboardState();
  return <FunnelReport state={state} params={params} comparison={comparison} onChange={update} />;
};

export default Page;
