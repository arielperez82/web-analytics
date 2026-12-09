"use client";

import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";

const ICONS = {
  chart: "M4 20V10M10 20V4M16 20v-8M22 20H2",
  pages: "M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6",
  gauge: "M4 18a8 8 0 1 1 16 0M12 18l4-6",
  funnel: "M3 4h18l-7 8v6l-4 2v-8z",
  paths: "M7 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM21 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM5 16V10a4 4 0 0 1 4-4h8",
  chevrons: "M9 6l6 6-6 6",
} as const;

type IconName = keyof typeof ICONS;

export type SidebarNavProps = {
  readonly items: readonly {
    readonly href: string;
    readonly label: string;
    readonly icon: Exclude<IconName, "chevrons">;
    readonly active: boolean;
  }[];
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly brand?: string;
  readonly site?: ReactNode;
  readonly account?: ReactNode;
};

const Icon = ({ name }: { readonly name: IconName }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);

export const SidebarNav = ({ items, collapsed, onToggle, brand, site, account }: SidebarNavProps) => {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [animate, setAnimate] = useState(false);
  const pointer = useRef(false);
  const shown = collapsed ? (hovered ?? focused) : null;
  return (
    <nav className="sidebar" aria-label="Main" data-collapsed={collapsed} data-animate={animate}>
      <div className="sidebar-head">
        {brand === undefined ? null : (
          <span className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className={collapsed ? "ds-sr" : "brand-name"}>{brand}</span>
          </span>
        )}
        <button
          type="button"
          className="ds-btn sidebar-toggle"
          aria-label="Sidebar"
          aria-expanded={!collapsed}
          onClick={() => {
            setAnimate(true);
            onToggle();
          }}
        >
          <Icon name="chevrons" />
        </button>
      </div>
      {collapsed || site === undefined ? null : <div className="sidebar-site">{site}</div>}
      <ul>
        {items.map(({ href, label, icon, active }) => (
          <li key={label}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              onMouseEnter={() => setHovered(label)}
              onMouseLeave={() => setHovered(null)}
              onPointerDown={() => {
                pointer.current = true;
              }}
              onFocus={() => {
                if (!pointer.current) setFocused(label);
                pointer.current = false;
              }}
              onBlur={() => setFocused(null)}
            >
              <Icon name={icon} />
              <span className={collapsed ? "ds-sr" : undefined}>{label}</span>
            </Link>
            {shown === label ? (
              <span role="tooltip" className="side-tip">
                {label}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {account === undefined ? null : <div className="sidebar-account">{account}</div>}
    </nav>
  );
};
