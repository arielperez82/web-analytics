"use client";

import type { ThemeChoice } from "@/lib/theme";
import { useTheme } from "@/lib/use-theme";

const ICONS: Readonly<Record<ThemeChoice, string>> = {
  system: "M3 5h18v11H3zM8 20h8M12 16v4",
  light: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  dark: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z",
};

const OPTIONS: readonly { readonly value: ThemeChoice; readonly label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const ThemeSelector = () => {
  const { choice, choose } = useTheme();
  return (
    <div className="theme-select" role="radiogroup" aria-label="Theme">
      {OPTIONS.map(({ value, label }) => (
        <label key={value} className="theme-option" title={label}>
          <input
            type="radio"
            name="theme"
            className="ds-sr"
            checked={choice === value}
            onChange={() => choose(value)}
          />
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={ICONS[value]} />
          </svg>
          <span className="ds-sr">{label}</span>
        </label>
      ))}
    </div>
  );
};
