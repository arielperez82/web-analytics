import { textParamSql } from "./text-param";

export const MAX_PAGE_ROWS = 1000;
export const MAX_SEARCH_LENGTH = 200;

export const pageLimitSql = (defaultLimit: number): string =>
  `LIMIT {{ Int32(skip, 0) }}, least({{ Int32(limit, ${String(defaultLimit)}) }}, ${String(MAX_PAGE_ROWS)})`;

export const searchTextSql = (description: string): string =>
  `left(${textParamSql({ name: "search", description })}, ${String(MAX_SEARCH_LENGTH)})`;
