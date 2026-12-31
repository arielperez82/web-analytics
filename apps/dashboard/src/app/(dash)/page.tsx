import { redirect } from "next/navigation";

import { pageScreenFor, type RouteQuery } from "@/lib/dashboard-state";

import { OverviewView } from "./OverviewView";

export const dynamic = "force-dynamic";

const Page = async ({ searchParams }: { searchParams: Promise<RouteQuery> }) => {
  const pageScreen = pageScreenFor(await searchParams);
  if (pageScreen !== undefined) redirect(pageScreen);
  return <OverviewView />;
};

export default Page;
