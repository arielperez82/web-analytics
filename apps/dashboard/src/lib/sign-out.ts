import { signOut } from "next-auth/react";

/** Pasted projects belong to the sign-in, so they go first; failing to drop them must not keep anyone signed in. */
export const signOutAndForget = async (): Promise<void> => {
  await fetch("/api/projects", { method: "DELETE" }).catch(() => undefined);
  await signOut({ callbackUrl: "/login" });
};
