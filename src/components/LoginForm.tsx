"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { login, type ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessage } from "@/components/FormMessage";
import { ForgotPasswordHelp } from "@/components/ForgotPasswordHelp";
import { inputClass } from "@/components/SelectWrapper";
import { dimmedClass } from "@/lib/ui";
import { PasskeySignInButton } from "@/components/PasskeySignInButton";
import { GithubSignInButton } from "@/components/GithubSignInButton";

export function LoginForm({
  smtpConfigured = false,
  githubConfigured = false,
  passkeysAvailable = false,
  callbackUrl = "/dashboard",
}: {
  smtpConfigured?: boolean;
  githubConfigured?: boolean;
  /** #344 — APP_URL is set and at least one passkey is registered. */
  passkeysAvailable?: boolean;
  /** Already reduced to a same-origin path by the login page (#341). */
  callbackUrl?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(login, null);
  const totpRequired = Boolean(state?.totpRequired);

  // Controlled, rather than relying on the DOM to retain values: a Server
  // Action submission resets uncontrolled form fields even though the page
  // never navigates, which would otherwise wipe email/password between the
  // password step and the follow-up two-factor step.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");

  return (
    <div className="space-y-4">
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <div className="space-y-1">
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            readOnly={totpRequired}
            autoComplete="email"
            className={totpRequired ? `${inputClass} ${dimmedClass}` : inputClass}
          />
        </div>

        <div className={totpRequired ? "hidden" : "space-y-1"}>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            {smtpConfigured && (
              <Link
                href="/forgot-password"
                className="text-xs text-accent hover:underline pointer-coarse:-mb-1 pointer-coarse:-mt-3 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
              >
                Forgot your password?
              </Link>
            )}
          </div>
          <input
            id="password"
            name="password"
            type="password"
            required={!totpRequired}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className={inputClass}
          />
          {!smtpConfigured && (
            <p className="text-xs text-muted">
              Forgot your password? <ForgotPasswordHelp />
            </p>
          )}
        </div>

        {totpRequired && (
          <div className="space-y-1">
            <label htmlFor="totpCode" className="text-sm font-medium">
              Two-factor code
            </label>
            <input
              id="totpCode"
              name="totpCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="6-digit code or recovery code"
              className={inputClass}
            />
            <p className="text-xs text-muted">
              Enter the code from your authenticator app, or one of your recovery codes.
            </p>
          </div>
        )}

        <FormMessage attempt={state} error={state?.error} success={state?.success} />

        <SubmitButton className="w-full" pendingText={totpRequired ? "Verifying…" : "Signing in…"}>
          {totpRequired ? "Verify" : "Sign in"}
        </SubmitButton>
      </form>

      {!totpRequired && (passkeysAvailable || githubConfigured) && (
        <>
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-background px-2 text-muted">or</span>
            </div>
          </div>

          {passkeysAvailable && <PasskeySignInButton callbackUrl={callbackUrl} />}
          {githubConfigured && <GithubSignInButton callbackUrl={callbackUrl} />}
        </>
      )}
    </div>
  );
}
