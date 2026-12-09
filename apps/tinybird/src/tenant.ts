import { p } from "@tinybirdco/sdk";

import { textParamSql } from "./text-param";

export const tenantScopeSql = `
            AND tenant_id = {{ String(tenant_id, description="Tenant ID; required", required=True) }}`;

export const tenantParam = p.string().describe("Tenant ID; required");

export const domainParamSql = (description = "Filter by domain"): string => textParamSql({ name: "domain", description });
