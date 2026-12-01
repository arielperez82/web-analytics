import { notFound } from "next/navigation";

import { reportBySlug } from "@/lib/reports";

import { CampaignsReportView } from "./CampaignsReportView";
import { ReportView } from "./ReportView";

const Page = async ({ params }: { params: Promise<{ report: string }> }) => {
  const slug = (await params).report;
  if (slug === "campaigns") return <CampaignsReportView />;
  const report = reportBySlug(slug);
  if (!report) notFound();
  return <ReportView report={report} />;
};

export default Page;
