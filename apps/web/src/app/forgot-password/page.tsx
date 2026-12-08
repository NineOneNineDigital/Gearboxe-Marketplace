"use client";

import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { useSignIn } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useState } from "react";

type SecondFactor = {
  strategy: "totp" | "backup_code" | "phone_code" | "email_code";
  label: string;
  id?: string;
};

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
  const [secondFactors, setSecondFactors] = useState<SecondFactor[]>([]);
  const [selectedFactor, setSelectedFactor] = useState<SecondFactor | null>(null);
  const [secondCode, setSecondCode] = useState("");
  const [needsSecondFactor, setNeedsSecondFactor] = useState(false);

  const finishSignIn = async (session: string | null) => {
    if (!setActive) throw new Error("Sign in is not ready");
    await setActive({ session });
    window.location.replace("/myAccount");
  };

  const selectSecondFactor = async (factor: SecondFactor) => {
    if (!isLoaded || !signIn || busy) return;
    setBusy(true);
    setError("");
    try {
      if (factor.strategy === "phone_code") {
        await signIn.prepareSecondFactor({ strategy: "phone_code", phoneNumberId: factor.id });
      } else if (factor.strategy === "email_code") {
        await signIn.prepareSecondFactor({ strategy: "email_code", emailAddressId: factor.id });
      }
      setSecondCode("");
      setSelectedFactor(factor);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isLoaded || !signIn || busy) return;
    setBusy(true);
    setError("");
    try {
      if (selectedFactor) {
        const result = await signIn.attemptSecondFactor({ strategy: selectedFactor.strategy, code: secondCode.trim() });
        if (result.status === "complete") await finishSignIn(result.createdSessionId);
        else setError("Additional verification could not be completed. Please try again.");
        return;
      }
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
        await finishSignIn(result.createdSessionId);
      } else if (result.status === "needs_second_factor") {
        setNeedsSecondFactor(true);
        const factors = (result.supportedSecondFactors ?? []).flatMap((factor): SecondFactor[] => {
          if (factor.strategy === "totp") return [{ strategy: "totp", label: "Authenticator app" }];
          if (factor.strategy === "backup_code") return [{ strategy: "backup_code", label: "Backup code" }];
          if (factor.strategy === "phone_code") return [{ strategy: "phone_code", label: `Text message to ${factor.safeIdentifier}`, id: factor.phoneNumberId }];
          if (factor.strategy === "email_code") return [{ strategy: "email_code", label: `Email code to ${factor.safeIdentifier}`, id: factor.emailAddressId }];
          return [];
        });
        setSecondFactors(factors);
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
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {secondFactors.length > 0 && !selectedFactor ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">Choose an additional verification method to finish signing in.</p>
            {secondFactors.map(factor => <Button key={`${factor.strategy}-${factor.id ?? ""}`} type="button" variant="outline" className="w-full" disabled={busy} onClick={() => void selectSecondFactor(factor)}>{factor.label}</Button>)}
          </div>
        ) : secondFactors.length === 0 && needsSecondFactor ? (
          <p role="status" className="text-sm text-gray-700">This account requires another verification method that is not available here. <Link href="/contact" className="text-primary underline underline-offset-4">Contact Gearboxe support</Link> for help.</p>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            {selectedFactor ? (
              <>
                <p className="text-sm text-gray-700">Complete verification with {selectedFactor.label.toLowerCase()}.</p>
                <div className="space-y-2">
                  <Label htmlFor="second-code">{selectedFactor.strategy === "backup_code" ? "Backup code" : "Verification code"}</Label>
                  <Input id="second-code" autoComplete="one-time-code" value={secondCode} onChange={event => setSecondCode(event.target.value)} required />
                </div>
                {secondFactors.length > 1 && <button type="button" className="text-sm text-primary underline underline-offset-4" onClick={() => setSelectedFactor(null)}>Use another method</button>}
              </>
            ) : (
              <>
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
              </>
            )}
            <Button type="submit" className="w-full" disabled={!isLoaded || busy}>
              {busy ? "Please wait…" : selectedFactor ? "Verify and sign in" : codeSent ? "Reset password" : "Send reset code"}
            </Button>
          </form>
        )}
        <p className="text-center text-sm text-gray-600"><Link href="/sign-in" className="font-medium text-primary underline underline-offset-4">Back to sign in</Link></p>
      </Card>
    </div>
  );
}
