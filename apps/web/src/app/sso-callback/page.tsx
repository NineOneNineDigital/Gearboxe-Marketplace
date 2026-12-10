"use client";

import { AuthShell } from "@/components/ui/auth-shell";
import { policyConsentPath } from "@/lib/auth-return";
import { bindSignupPolicyIntent } from "@/lib/signup-policy-intent";
import { useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export default function SsoCallbackPage() {
  const clerk = useClerk();
  const started = useRef(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void clerk.handleRedirectCallback({
      signInUrl: "/sign-in",
      signUpUrl: "/sign-up",
      secondFactorUrl: "/sign-in",
      signInFallbackRedirectUrl: "/myAccount",
      signUpFallbackRedirectUrl: policyConsentPath(""),
    }, async to => {
      try {
        const destination = new URL(to, window.location.origin);
        if (destination.origin === window.location.origin && destination.pathname === "/accept-policies") {
          const token = destination.searchParams.get("policyIntent");
          const createdUserId = clerk.client.signUp.createdUserId;
          if (token && createdUserId) bindSignupPolicyIntent(window.sessionStorage, token, createdUserId);
        }
      } catch { /* malformed destination or storage unavailable; manual acceptance remains available */ }
      window.location.assign(to);
    }).catch(() => setError(true));
  }, [clerk]);

  return <AuthShell area="market">
    <div className="space-y-4 text-center">
      {error ? <><h1 className="text-xl font-semibold text-gray-900">Google sign-in could not be completed</h1><Link href="/sign-in" className="text-sm font-medium text-primary underline">Return to sign in</Link></> : <p className="text-sm text-gray-600" role="status">Completing sign in…</p>}
    </div>
    <div id="clerk-captcha" />
  </AuthShell>;
}
