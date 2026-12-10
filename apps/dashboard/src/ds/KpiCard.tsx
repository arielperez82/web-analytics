"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

type KpiCardProps = {
  readonly label: string;
  readonly value: string;
  readonly delta?: ReactNode;
  readonly tips?: readonly string[];
  readonly trend?: ReactNode;
  readonly selected?: boolean;
  readonly onSelect?: () => void;
  readonly tone?: "good" | "warn" | "bad";
  readonly toneWord?: string;
};

const useClickTip = () => {
  const [open, setOpen] = useState(false);
  const icon = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && [icon.current, tip.current].some((element) => element?.contains(target) === true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!inside(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  return { open, icon, tip, toggle: () => setOpen((was) => !was) };
};

const InfoIcon = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
    <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="8" cy="4.75" r="1" fill="currentColor" />
    <path d="M8 7.25v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const KpiCard = ({ label, value, delta, tips = [], trend, selected, onSelect, tone, toneWord }: KpiCardProps) => {
  const base = useId();
  const ids = { label: `${base}-label`, value: `${base}-value`, delta: `${base}-delta`, tip: `${base}-tip` };
  const { open, icon, tip, toggle } = useClickTip();
  const explained = tips.length > 0;
  const described = [ids.value, ...(delta === undefined ? [] : [ids.delta])].join(" ");
  const head = (
    <div className="kpi-label">
      <span id={ids.label}>{label}</span>
      {explained ? (
        <button
          ref={icon}
          type="button"
          className="kpi-info"
          aria-label={`About ${label}`}
          aria-expanded={open}
          aria-controls={ids.tip}
          onClick={toggle}
        >
          <InfoIcon />
        </button>
      ) : null}
    </div>
  );
  const explanation = explained ? (
    <span ref={tip} id={ids.tip} role="tooltip" className="kpi-tip" hidden={!open}>
      {tips.map((text, index) => (
        <small key={`${String(index)}-${text}`}>{text}</small>
      ))}
    </span>
  ) : null;
  const figures = (
    <>
      <strong id={ids.value} data-tone={tone}>
        {value}
        {toneWord === undefined ? null : <span className="ds-sr"> {toneWord}</span>}
      </strong>
      {delta === undefined ? null : (
        <span id={ids.delta} className="delta">
          {delta}
        </span>
      )}
      {trend === undefined ? null : <span className="spark-slot">{trend}</span>}
    </>
  );
  if (onSelect === undefined)
    return (
      <div role="group" className="card kpi" aria-labelledby={ids.label} aria-describedby={described}>
        {head}
        <div className="kpi-figures">{figures}</div>
        {explanation}
      </div>
    );
  return (
    <div className="card kpi kpi-selectable">
      {head}
      <button
        type="button"
        className="kpi-figures kpi-select"
        aria-pressed={selected}
        aria-labelledby={ids.label}
        aria-describedby={described}
        onClick={onSelect}
      >
        {figures}
      </button>
      {explanation}
    </div>
  );
};
