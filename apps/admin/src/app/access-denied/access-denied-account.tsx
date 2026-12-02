"use client";

import { useAuth, useUser } from "@clerk/nextjs";

export function AccessDeniedAccount() {
  const { user } = useUser();
  const { signOut } = useAuth();

  if (!user) return null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-[hsl(var(--gunmetal))]">
        Signed in as {user.primaryEmailAddress?.emailAddress ?? "this account"}
      </p>
      <button
        type="button"
        className="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
        onClick={() => void signOut({ redirectUrl: "/sign-in" })}
      >
        Sign out and switch accounts
      </button>
    </div>
  );
}
