"use client";

import { signOut } from "next-auth/react";

import { parseThemeChoice, type ThemeChoice } from "@/lib/theme";
import { usePopover } from "@/lib/use-popover";
import { useTheme } from "@/lib/use-theme";

const THEMES: readonly { readonly value: ThemeChoice; readonly label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "contrast", label: "High contrast" },
];

export const AccountMenu = ({ email, collapsed }: { readonly email: string; readonly collapsed: boolean }) => {
  const popover = usePopover();
  const { choice, choose } = useTheme();
  return (
    <div className="account-menu" ref={popover.container}>
      <button
        type="button"
        ref={popover.trigger}
        className="account-trigger"
        aria-label="Account menu"
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={popover.toggle}
      >
        <span className="account-initial" aria-hidden="true">
          {email.slice(0, 1).toUpperCase()}
        </span>
        <span className={collapsed ? "ds-sr" : "account-email"}>{email}</span>
      </button>
      {popover.open && (
        <div className="popover account-popover" role="dialog" aria-label="Account">
          <span className="account-signed-in">{email}</span>
          <label className="filter">
            Theme
            <select aria-label="Theme" value={choice} onChange={(e) => choose(parseThemeChoice(e.target.value))}>
              {THEMES.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => void signOut({ callbackUrl: "/login" })}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
};
