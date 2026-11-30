"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { lineHeights } from "@/lib/chart-axis";
import { FULL, pathOf, xOf } from "@/lib/chart-path";
import { formatNumber } from "@/lib/format";
import type { TrendPoint } from "@/lib/use-series";

const NO_DATA = "no data";

const reading = (value: number | null, format: (value: number) => string): string =>
  value === null ? NO_DATA : format(value);

const describe = ({ label, current, previousLabel, previous }: TrendPoint, format: (value: number) => string): string =>
  previous === null
    ? `${label}: ${reading(current, format)}`
    : `${label}: ${reading(current, format)} · ${String(previousLabel)}: ${format(previous)}`;

const areaOf = (heights: readonly (number | null)[]): string | undefined =>
  heights.length < 2 || heights.some((height) => height === null)
    ? undefined
    : `${pathOf(heights)} L${xOf(heights.length - 1, heights.length)},${FULL} L${xOf(0, heights.length)},${FULL} Z`;

const edgeOf = (index: number, count: number): "start" | "end" | "middle" => {
  if (index === 0) return "start";
  return index === count - 1 ? "end" : "middle";
};

const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, step: 1 | -1): void => {
  const points = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button.col") ?? []);
  const next = points[points.indexOf(event.currentTarget) + step];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
};

const focusEnd = (event: KeyboardEvent<HTMLButtonElement>, end: "first" | "last"): void => {
  const points = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button.col") ?? []);
  const target = end === "first" ? points[0] : points.at(-1);
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
};

const onKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
  if (event.key === "ArrowRight") moveFocus(event, 1);
  if (event.key === "ArrowLeft") moveFocus(event, -1);
  if (event.key === "Home") focusEnd(event, "first");
  if (event.key === "End") focusEnd(event, "last");
};

export const LineChart = ({
  points,
  selected,
  drillable,
  gridlines,
  format = formatNumber,
  onDrill,
}: {
  points: readonly TrendPoint[];
  format?: (value: number) => string;
  selected: string | undefined;
  drillable: boolean;
  gridlines: readonly number[];
  onDrill: (label: string) => void;
}) => {
  const heights = lineHeights(points);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  const tabStop = points.some((point) => point.label === lastFocused) ? lastFocused : points[0]?.label;
  const active = dismissed ? -1 : points.findIndex((point) => point.label === (hovered ?? focused));
  const showing = active !== -1;
  useEffect(() => {
    if (!showing) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setDismissed(true);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [showing]);
  const stop = useRef<HTMLButtonElement | null>(null);
  const lostFocus = focused !== null && !points.some((point) => point.label === focused);
  useEffect(() => {
    if (lostFocus) stop.current?.focus();
  }, [lostFocus]);
  const enter = (label: string, show: (label: string) => void) => {
    setDismissed(false);
    show(label);
  };
  const activePoint = points[active];
  const activeHeight = heights.current[active];
  const anchorHeight = activeHeight ?? heights.previous[active] ?? 0;
  const area = areaOf(heights.current);
  const left = `${xOf(active, points.length)}%`;
  return (
    <>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {gridlines.map((percent) => (
          <line key={percent} data-gridline className="gridline" x1="0" x2="100" y1={FULL - percent} y2={FULL - percent} />
        ))}
        {area === undefined ? null : <path data-area className="area" d={area} />}
        <path data-line="previous" className="line previous" d={pathOf(heights.previous)} />
        <path data-line="current" className="line current" d={pathOf(heights.current)} />
      </svg>
      {points.map((point) => (
        <button
          key={point.label}
          className="col"
          aria-disabled={!drillable}
          aria-pressed={selected === point.label}
          aria-label={describe(point, format)}
          onClick={() => drillable && onDrill(point.label)}
          onMouseEnter={() => enter(point.label, setHovered)}
          onMouseLeave={() => setHovered(null)}
          ref={point.label === tabStop ? stop : undefined}
          tabIndex={point.label === tabStop ? 0 : -1}
          onFocus={() => {
            setLastFocused(point.label);
            enter(point.label, setFocused);
          }}
          onBlur={() => setFocused(null)}
          onKeyDown={onKey}
        />
      ))}
      {activePoint === undefined ? null : (
        <>
          {activeHeight == null ? null : (
            <span data-marker aria-hidden="true" className="marker" style={{ left, bottom: `${activeHeight}%` }} />
          )}
          <div
            role="tooltip"
            className="tip"
            data-edge={edgeOf(active, points.length)}
            style={{ left, bottom: `min(calc(${anchorHeight}% + 14px), calc(100% - 70px))` }}
          >
            <small>{activePoint.label}</small>
            <strong>{activePoint.current === null ? "No data" : format(activePoint.current)}</strong>
            {activePoint.previous === null ? null : (
              <small>{`${String(activePoint.previousLabel)}: ${format(activePoint.previous)}`}</small>
            )}
          </div>
        </>
      )}
    </>
  );
};
