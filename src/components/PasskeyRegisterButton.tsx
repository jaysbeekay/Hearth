"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { startRegistration } from "@simplewebauthn/browser";
import { buttonClass, inputClass } from "@/lib/ui";
import { cn } from "@/lib/utils";

export function PasskeyRegisterButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function register() {
    setError(null);
    setPending(true);
    try {
      // A passkey signs in on its own, so adding one asks for the password.
      const passwordInput = document.getElementById("passkey-password") as HTMLInputElement | null;
      const optRes = await fetch("/api/auth/passkey/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwordInput?.value ?? "" }),
      });

      if (!optRes.ok) {
        const body = await optRes.json().catch(() => ({}));
        setError(body.error ?? "Failed to start registration.");
        return;
      }
      const options = await optRes.json();

      let attestation;
      try {
        attestation = await startRegistration({ optionsJSON: options });
      } catch (err) {
        if (err instanceof Error && err.name === "NotAllowedError") {
          setError("Registration was cancelled.");
        } else {
          setError("Passkey registration failed. Try again.");
        }
        return;
      }

      const nicknameInput = document.getElementById("passkey-nickname") as HTMLInputElement | null;
      const nickname = nicknameInput?.value?.trim() || undefined;

      const verRes = await fetch("/api/auth/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: attestation, nickname }),
      });
      const verBody = await verRes.json().catch(() => ({}));

      if (!verRes.ok || !verBody.verified) {
        setError(verBody.error ?? "Verification failed.");
        return;
      }

      router.refresh();
    } catch {
      setError("An unexpected error occurred. Try again.");
    } finally {
      const passwordInput = document.getElementById("passkey-password") as HTMLInputElement | null;
      if (passwordInput) passwordInput.value = "";
      setPending(false);
    }
  }

  return (
    // Not a <form>: before hydration a native submit would send the password
    // in a GET query string. Enter in the password field registers instead.
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor="passkey-password" className="text-sm font-medium">
          Current password
        </label>
        <input
          id="passkey-password"
          type="password"
          autoComplete="current-password"
          aria-describedby="passkey-password-hint"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !pending) {
              event.preventDefault();
              void register();
            }
          }}
          className={inputClass}
        />
        <p id="passkey-password-hint" className="text-xs text-muted">
          A passkey signs you in on its own, so adding one needs your password.
        </p>
      </div>
      <div className="flex gap-2">
        <input
          id="passkey-nickname"
          type="text"
          placeholder="Nickname (e.g. MacBook Touch ID)"
          maxLength={100}
          className={cn(inputClass, "flex-1")}
        />
        <button
          type="button"
          onClick={register}
          disabled={pending}
          className={buttonClass("secondary")}
        >
          {pending ? "Registering…" : "Add passkey"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
