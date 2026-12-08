import { parseGoals } from "@/lib/goals";

import { ConversionPathsView } from "./ConversionPathsView";

export const dynamic = "force-dynamic";

const Page = () => {
  const { goals, errors } = parseGoals(process.env.DASHBOARD_GOALS);
  return <ConversionPathsView goals={goals} goalErrors={errors} />;
};

export default Page;
