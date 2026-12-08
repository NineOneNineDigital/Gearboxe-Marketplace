"use client";

import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { useSignIn } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useState } from "react";

function errorMessage(error: unknown) {
  return isClerkAPIResponseError(error)
    ? error.errors[0]?.longMessage || error.errors[0]?.message || "Password reset failed. Please try again."
    : "Password reset failed. Please try again.";
}

export default function ForgotPasswordPage() {
  const { isLoaded, signIn, setActive } = useSignIn();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsMoreVerification, setNeedsMoreVerification] = useState(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isLoaded || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!codeSent) {
        await signIn.create({ identifier: email.trim(), strategy: "reset_password_email_code" });
        setCodeSent(true);
        return;
      }

      const result = await signIn.attemptFirstFactor({
        strategy: "reset_password_email_code",
        code: code.trim(),
        password,
      });
      if (result.status === "complete") {
        await setActive({ session: result.createdSessionId });
        window.location.replace("/myAccount");
      } else if (result.status === "needs_second_factor") {
        setNeedsMoreVerification(true);
      } else {
        setError("Password reset could not be completed. Please try again.");
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full space-y-6">
      <div className="text-center">
        <h1 className="text-3xl font-bold text-gray-900">Reset your password</h1>
        <p className="mt-2 text-gray-600">We will email a reset code to your account address.</p>
      </div>
      <Card className="space-y-5 border-gray-200 bg-white p-8 shadow-lg">
        {needsMoreVerification ? (
          <p role="status" className="text-sm text-gray-700">
            Your password was updated. Additional verification is required for this account. Return to sign in or contact Gearboxe support if you cannot continue.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
            {!codeSent ? (
              <div className="space-y-2">
                <Label htmlFor="reset-email">Email address</Label>
                <Input id="reset-email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required />
              </div>
            ) : (
              <>
                <p role="status" className="text-sm text-gray-700">Enter the code sent to {email} and choose a new password.</p>
                <div className="space-y-2">
                  <Label htmlFor="reset-code">Email code</Label>
                  <Input id="reset-code" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={event => setCode(event.target.value)} required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-password">New password</Label>
                  <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required />
                </div>
              </>
            )}
            <Button type="submit" className="w-full" disabled={!isLoaded || busy}>
              {busy ? "Please wait…" : codeSent ? "Reset password" : "Send reset code"}
            </Button>
          </form>
        )}
        <p className="text-center text-sm text-gray-600"><Link href="/sign-in" className="font-medium text-primary underline underline-offset-4">Back to sign in</Link></p>
      </Card>
    </div>
  );
}
