"use client";

import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleIcon } from "@/components/ui/google-icon";
import { listingReturnPath, signInReturnPath } from "@/lib/auth-return";
import { useAuth, useSignIn } from "@clerk/nextjs";
import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type SignInResource = Awaited<ReturnType<NonNullable<ReturnType<typeof useSignIn>["signIn"]>["create"]>>;
type SecondFactor = Extract<NonNullable<SignInResource["supportedSecondFactors"]>[number],
  { strategy: "totp" | "backup_code" | "phone_code" | "email_code" }>;
const OAUTH_RETURN_KEY = "gearboxe-oauth-return";

function codeFactors(attempt: SignInResource): SecondFactor[] {
  return (attempt.supportedSecondFactors ?? []).filter((factor): factor is SecondFactor =>
    factor.strategy === "totp" || factor.strategy === "backup_code" ||
    factor.strategy === "phone_code" || factor.strategy === "email_code");
}

function factorLabel(factor: SecondFactor) {
  if (factor.strategy === "totp") return "Authenticator app";
  if (factor.strategy === "phone_code") return "Text message";
  if (factor.strategy === "email_code") return "Email";
  return "Backup code";
}

function savedOAuthReturnPath() {
  try {
    const raw = sessionStorage.getItem(OAUTH_RETURN_KEY);
    if (!raw) return "/myAccount";
    const saved = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof saved.path !== "string" || typeof saved.at !== "number" || Date.now() - saved.at > 5 * 60_000) return "/myAccount";
    return signInReturnPath(`?next=${encodeURIComponent(saved.path)}`);
  } catch {
    return "/myAccount";
  }
}

export default function SignInPage() {
  const { isLoaded, signIn, setActive } = useSignIn();
  const { isSignedIn, isLoaded: authLoaded } = useAuth();
  const [emailAddress, setEmailAddress] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [returnTo, setReturnTo] = useState("/myAccount");
  const [factors, setFactors] = useState<SecondFactor[]>([]);
  const [selectedFactor, setSelectedFactor] = useState<SecondFactor | null>(null);
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"password" | "second-factor">("password");
  const resumingSecondFactor = useRef(false);

  useEffect(() => setReturnTo(signInReturnPath(window.location.search)), []);
  const signupDestination = returnTo.startsWith("/accept-policies?")
    ? listingReturnPath(returnTo.slice("/accept-policies".length)) : returnTo;

  // Clerk returns OAuth sign-ins needing another factor to this route.
  useEffect(() => {
    if (!isLoaded || !signIn || mode !== "password" || signIn.status !== "needs_second_factor" || resumingSecondFactor.current) return;
    if (!sessionStorage.getItem(OAUTH_RETURN_KEY)) return;
    resumingSecondFactor.current = true;
    setReturnTo(savedOAuthReturnPath());
    const available = codeFactors(signIn);
    setFactors(available);
    const preferred = available.find(factor => factor.strategy === "totp") ?? available[0];
    if (preferred) void selectFactor(preferred);
    else setError("No supported verification method is available for this account. Contact Gearboxe support.");
  // selectFactor uses the current sign-in resource and is called only once per resumed attempt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, mode, signIn]);

  // A full navigation ensures Clerk's newly active session is available to
  // the destination page, including when the client router is still hydrating.
  useEffect(() => {
    if (authLoaded && isSignedIn) {
      const timer = setTimeout(() => {
        const destination = new URLSearchParams(window.location.search).has("next")
          ? signInReturnPath(window.location.search)
          : sessionStorage.getItem(OAUTH_RETURN_KEY) ? savedOAuthReturnPath() : returnTo;
        sessionStorage.removeItem(OAUTH_RETURN_KEY);
        window.location.replace(destination);
      }, 100);

      return () => clearTimeout(timer);
    }
  }, [authLoaded, isSignedIn, returnTo]);

  const finish = async (attempt: SignInResource) => {
    if (!attempt.createdSessionId || !setActive) throw new Error("No session was created. Please try again.");
    await setActive({ session: attempt.createdSessionId });
    sessionStorage.removeItem(OAUTH_RETURN_KEY);
    window.location.replace(returnTo);
  };

  const selectFactor = async (factor: SecondFactor) => {
    if (!isLoaded || !signIn) return;
    try {
      setIsLoading(true);
      setError("");
      setMode("second-factor");
      setSelectedFactor(null);
      if (factor.strategy === "phone_code") {
        await signIn.prepareSecondFactor({ strategy: "phone_code", phoneNumberId: factor.phoneNumberId });
      } else if (factor.strategy === "email_code") {
        await signIn.prepareSecondFactor({ strategy: "email_code", emailAddressId: factor.emailAddressId });
      }
      setSelectedFactor(factor);
      setCode("");
    } catch (caught) {
      setError(isClerkAPIResponseError(caught) ? caught.errors[0]?.message || "Verification could not start." : "Verification could not start.");
    } finally {
      setIsLoading(false);
    }
  };

  const continueAttempt = async (attempt: SignInResource) => {
    if (attempt.status === "complete") return finish(attempt);
    if (attempt.status === "needs_second_factor") {
      const available = codeFactors(attempt);
      setFactors(available);
      const preferred = available.find(factor => factor.strategy === "totp") ?? available[0];
      if (!preferred) throw new Error("No supported verification method is available for this account. Contact Gearboxe support.");
      await selectFactor(preferred);
      return;
    }
    throw new Error("This account needs another sign-in step. Contact Gearboxe support.");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded || !signIn || isLoading) return;

    // Check if user is already signed in
    if (isSignedIn) {
      window.location.replace(new URLSearchParams(window.location.search).has("next")
        ? signInReturnPath(window.location.search) : returnTo);
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      if (mode === "password") {
        resumingSecondFactor.current = true;
        sessionStorage.removeItem(OAUTH_RETURN_KEY);
        await continueAttempt(await signIn.create({ identifier: emailAddress.trim(), password }));
      } else if (selectedFactor) {
        await continueAttempt(await signIn.attemptSecondFactor({ strategy: selectedFactor.strategy, code: code.trim() }));
      }
    } catch (err: unknown) {
      const errorMessage =
        isClerkAPIResponseError(err)
          ? err.errors[0]?.message || "An error occurred during sign in"
          : err instanceof Error ? err.message : "An error occurred during sign in";

      // Handle session already exists error
      if (
        errorMessage.includes("session already exists") ||
        errorMessage.includes("already signed in")
      ) {
        window.location.replace(new URLSearchParams(window.location.search).has("next")
          ? signInReturnPath(window.location.search) : returnTo);
        return;
      }

      setError(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  // Show loading while checking for existing session
  if (!isLoaded || !authLoaded) {
    return (
      <div className="flex min-h-[20rem] items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  // If user is already signed in, show a brief message before redirect
  if (isSignedIn) {
    return (
      <div className="flex min-h-[20rem] items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4 text-gray-600">Redirecting to dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-8">
      <div className="w-full space-y-8">
        <div className="text-center">
          <h2 className="text-3xl font-bold text-gray-900 mb-2">
            Welcome back
          </h2>
          <p className="text-gray-600">
            Sign in to your Gearboxe Market account
          </p>
        </div>

        <Card className="p-8 shadow-lg bg-white border-gray-200">
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-lg text-sm">
                {error}
              </div>
            )}

            {mode === "password" && <><div className="space-y-2">
              <Label
                htmlFor="email"
                className="text-sm font-medium text-gray-700"
              >
                Email address
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                <Input
                  id="email"
                  type="email"
                  value={emailAddress}
                  onChange={(e) => setEmailAddress(e.target.value)}
                  className="pl-10 border-gray-300 focus:border-primary focus:ring-primary bg-white text-gray-900 placeholder:text-gray-500"
                  placeholder="Enter your email"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="password"
                className="text-sm font-medium text-gray-700"
              >
                Password
              </Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 pr-10 border-gray-300 focus:border-primary focus:ring-primary bg-white text-gray-900 placeholder:text-gray-500"
                  placeholder="Enter your password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <input
                  id="remember-me"
                  name="remember-me"
                  type="checkbox"
                  className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded"
                />
                <label
                  htmlFor="remember-me"
                  className="ml-2 block text-sm text-gray-700"
                >
                  Remember me
                </label>
              </div>
              <Link
                href="/forgot-password"
                className="text-sm text-primary hover:text-primary/80"
              >
                Forgot password?
              </Link>
            </div></>}

            {mode === "second-factor" && <>
              <p className="text-sm text-gray-700">{selectedFactor ? `Complete verification with ${factorLabel(selectedFactor).toLowerCase()}.` : "Choose a verification method to continue."}</p>
              {selectedFactor && <div className="space-y-2">
                <Label htmlFor="sign-in-code">{selectedFactor?.strategy === "backup_code" ? "Backup code" : "Verification code"}</Label>
                <Input id="sign-in-code" type="text" inputMode={selectedFactor?.strategy === "backup_code" ? "text" : "numeric"} autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value)} required />
              </div>}
              {(selectedFactor?.strategy === "phone_code" || selectedFactor?.strategy === "email_code") && <button type="button" className="text-sm text-primary underline underline-offset-4" disabled={isLoading} onClick={() => void selectFactor(selectedFactor)}>Resend code</button>}
              {(factors.length > 1 || !selectedFactor) && <div className="flex flex-wrap gap-2" aria-label="Verification methods">
                {factors.map(factor => <Button key={factor.strategy} type="button" size="sm" variant={selectedFactor?.strategy === factor.strategy ? "default" : "outline"} disabled={isLoading} onClick={() => void selectFactor(factor)}>{factorLabel(factor)}</Button>)}
              </div>}
            </>}

            <Button
              type="submit"
              className="w-full bg-primary hover:bg-primary/90 text-white py-3 text-base font-medium"
              disabled={isLoading || (mode === "second-factor" && !selectedFactor)}
            >
              {isLoading ? "Please wait…" : mode === "second-factor" ? "Verify and sign in" : "Sign in"}
            </Button>
            {mode === "second-factor" && <button type="button" className="w-full text-sm text-primary underline underline-offset-4" onClick={() => { setMode("password"); setSelectedFactor(null); setCode(""); setError(""); }}>Back to sign in</button>}
          </form>

          {mode === "password" && <div className="mt-6">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-200" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-white text-gray-500">
                  Or continue with
                </span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="mt-6 w-full border-gray-200 hover:bg-gray-50"
              disabled={isLoading}
              onClick={() => {
                setIsLoading(true);
                setError("");
                sessionStorage.setItem(OAUTH_RETURN_KEY, JSON.stringify({ path: signInReturnPath(window.location.search), at: Date.now() }));
                void signIn?.authenticateWithRedirect({
                  strategy: "oauth_google",
                  redirectUrl: "/sso-callback",
                  redirectUrlComplete: signInReturnPath(window.location.search),
                }).catch((err: unknown) => {
                  setError(isClerkAPIResponseError(err) ? err.errors[0]?.message || "Google sign-in could not start" : "Google sign-in could not start");
                  setIsLoading(false);
                });
              }}
            >
              <GoogleIcon className="mr-2 h-5 w-5" />
              Continue with Google
            </Button>
          </div>}
        </Card>

        <div className="text-center">
          <p className="text-sm text-gray-500">
            Don&apos;t have an account?{" "}
            <Link
              href={signupDestination === "/myAccount" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(signupDestination)}`}
              className="font-medium text-primary hover:text-primary/80"
            >
              Sign up here
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
