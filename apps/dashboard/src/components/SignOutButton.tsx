"use client";

import { Button } from "@/ds/Button";
import { signOutAndForget } from "@/lib/sign-out";

export const SignOutButton = () => <Button onClick={() => void signOutAndForget()}>Sign out</Button>;
