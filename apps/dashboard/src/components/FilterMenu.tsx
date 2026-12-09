"use client";

import { FILTER_CHOICES, FILTER_TITLE, type FilterChoice, type Filters, UNNAMED_VALUES } from "@/lib/filters";
import type { QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";
import { usePopover } from "@/lib/use-popover";

import type { Row } from "./ui";

const LIST_SIZE = "100";

const FilterSelect = ({
  choice,
  filters,
  params,
  onChange,
}: {
  choice: FilterChoice;
  filters: Filters;
  params: QueryParams;
  onChange: (filters: Filters) => void;
}) => {
  const { key: filterKey } = choice;
  const { data } = useEndpoint<Row>(choice.endpoint, {
    ...params,
    ...choice.params,
    [filterKey]: undefined,
    limit: LIST_SIZE,
  });
  const current = filters[filterKey];
  const values = Array.from(
    new Set([
      ...(data ?? []).map((row) => String(row[choice.labelKey] ?? "")).filter((value) => !UNNAMED_VALUES.includes(value)),
      ...(current ? [current] : []),
    ]),
  );
  const choose = (value: string) => {
    const others = Object.fromEntries(Object.entries(filters).filter(([key]) => key !== filterKey));
    onChange(value === "" ? others : { ...others, [filterKey]: value });
  };
  return (
    <label className="filter">
      {FILTER_TITLE[filterKey]}
      <select aria-label={FILTER_TITLE[filterKey]} value={current ?? ""} onChange={(e) => choose(e.target.value)}>
        <option value="">Any</option>
        {values.map((value) => (
          <option key={value} value={value}>{value}</option>
        ))}
      </select>
    </label>
  );
};

export const FilterMenu = ({
  filters,
  params,
  onChange,
  includeBots,
  onIncludeBotsChange,
}: {
  filters: Filters;
  params: QueryParams;
  onChange: (filters: Filters) => void;
  includeBots: boolean;
  onIncludeBotsChange: (include: boolean) => void;
}) => {
  const popover = usePopover();
  const count = Object.keys(filters).length + (includeBots ? 1 : 0);
  return (
    <div className="range" ref={popover.container}>
      <button ref={popover.trigger} aria-haspopup="dialog" aria-expanded={popover.open} onClick={popover.toggle}>
        Filters{count > 0 && <> <b>{count}</b></>} ▾
      </button>
      {popover.open && (
        <div className="popover" role="dialog" aria-label="Filters">
          {FILTER_CHOICES.map((choice) => (
            <FilterSelect key={choice.key} choice={choice} filters={filters} params={params} onChange={onChange} />
          ))}
          <label>
            <input type="checkbox" checked={includeBots} onChange={(e) => onIncludeBotsChange(e.target.checked)} /> Include bots
          </label>
        </div>
      )}
    </div>
  );
};
