"use client";

import Link from "next/link";
import { signOut } from "next-auth/react";

import { usePopover } from "@/lib/use-popover";

export const AccountMenu = ({
  email,
  collapsed,
  settingsHref,
}: {
  readonly email: string;
  readonly collapsed: boolean;
  readonly settingsHref: string;
}) => {
  const popover = usePopover();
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
        {!collapsed && <span className="account-email">{email}</span>}
      </button>
      {popover.open && (
        <div className="popover account-popover" role="dialog" aria-label="Account">
          <span className="account-signed-in">{email}</span>
          <Link href={settingsHref} onClick={popover.hide}>
            Settings
          </Link>
          <button type="button" onClick={() => void signOut({ callbackUrl: "/login" })}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
};
