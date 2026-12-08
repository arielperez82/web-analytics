import { redirect } from "next/navigation";

import { pageScreenFor, type RouteQuery } from "@/lib/dashboard-state";
import { parseGoals } from "@/lib/goals";

import { OverviewView } from "./OverviewView";

export const dynamic = "force-dynamic";

const Page = async ({ searchParams }: { searchParams: Promise<RouteQuery> }) => {
  const pageScreen = pageScreenFor(await searchParams);
  if (pageScreen !== undefined) redirect(pageScreen);
  const { goals, errors } = parseGoals(process.env.DASHBOARD_GOALS);
  return <OverviewView goals={goals} goalErrors={errors} />;
};

export default Page;
