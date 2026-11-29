import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { ReactNode } from "react";

export type NextRouter = AppRouterInstance;

export const WithSearchParams = ({ search, children }: { search: string; children: ReactNode }) => (
  <SearchParamsContext.Provider value={new URLSearchParams(search)}>{children}</SearchParamsContext.Provider>
);

export const WithNextRouter = ({ router, children }: { router: NextRouter; children: ReactNode }) => (
  <AppRouterContext.Provider value={router}>{children}</AppRouterContext.Provider>
);
