"use client";

import { useState } from "react";

import { ComboBox } from "@/ds/ComboBox";
import { FILTER_CHOICES, FILTER_TITLE, type FilterChoice, type Filters, UNNAMED_VALUES } from "@/lib/filters";
import type { QueryParams } from "@/lib/use-dashboard-state";
import { useDebounced } from "@/lib/use-debounced";
import { useEndpoint } from "@/lib/use-endpoint";
import { usePopover } from "@/lib/use-popover";

import type { Row } from "./ui";

const SUGGESTIONS = "20";
const SEARCH_PAUSE_MS = 250;

type FieldProps = {
  readonly choice: FilterChoice;
  readonly filters: Filters;
  readonly params: QueryParams;
  readonly onChange: (filters: Filters) => void;
};

const FilterField = ({ choice, filters, params, onChange }: FieldProps) => {
  const { key: filterKey } = choice;
  const current = filters[filterKey] ?? "";
  const [text, setText] = useState(current);
  const [used, setUsed] = useState(false);
  const search = useDebounced(text === current ? "" : text, SEARCH_PAUSE_MS);
  const { data } = useEndpoint<Row>(
    choice.endpoint,
    {
      ...params,
      ...choice.params,
      [filterKey]: undefined,
      search: search === "" ? undefined : search,
      limit: SUGGESTIONS,
    },
    used,
  );
  const suggestions = (data ?? [])
    .map((row) => String(row[choice.labelKey] ?? ""))
    .filter((value) => !UNNAMED_VALUES.includes(value));
  const others = Object.fromEntries(Object.entries(filters).filter(([key]) => key !== filterKey));
  const leave = () => {
    if (text === "" && current !== "") {
      onChange(others);
      return;
    }
    setText(current);
  };
  return (
    <ComboBox
      className="ds-combobox filter"
      label={FILTER_TITLE[filterKey]}
      value={text}
      placeholder="Any"
      suggestions={suggestions}
      onChange={setText}
      onFocus={() => setUsed(true)}
      onPick={(value) => onChange({ ...others, [filterKey]: value })}
      onBlur={leave}
    />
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
            <FilterField
              key={`${choice.key}:${filters[choice.key] ?? ""}`}
              choice={choice}
              filters={filters}
              params={params}
              onChange={onChange}
            />
          ))}
          <label>
            <input type="checkbox" checked={includeBots} onChange={(e) => onIncludeBotsChange(e.target.checked)} /> Include bots
          </label>
        </div>
      )}
    </div>
  );
};
