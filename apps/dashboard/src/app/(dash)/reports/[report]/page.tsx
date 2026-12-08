import { notFound } from "next/navigation";

import { reportBySlug } from "@/lib/reports";

import { CampaignsReportView } from "./CampaignsReportView";
import { EdgePagesReportView } from "./EdgePagesReportView";
import { PageScreenView } from "./PageScreenView";
import { ReportView } from "./ReportView";

const Page = async ({ params }: { params: Promise<{ report: string }> }) => {
  const slug = (await params).report;
  if (slug === "campaigns") return <CampaignsReportView />;
  if (slug === "paths") return <PageScreenView />;
  if (slug === "entry-pages") return <EdgePagesReportView edge="entry" />;
  if (slug === "exit-pages") return <EdgePagesReportView edge="exit" />;
  const report = reportBySlug(slug);
  if (!report) notFound();
  return <ReportView report={report} />;
};

export default Page;
