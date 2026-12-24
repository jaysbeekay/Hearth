"use client";

import { useActionState, useState } from "react";
import { Bot, FileText } from "lucide-react";
import { setupAdmin, type ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessage } from "@/components/FormMessage";
import { CurrencySelect } from "@/components/CurrencySelect";
import { inputClass } from "@/components/SelectWrapper";
import { dimmedClass } from "@/lib/ui";
import { MODULE_REGISTRY, type ModuleKey } from "@/lib/modules/registry";

// Setup-screen-only ordering: Travel last, since it's the module most new
// households defer. The nav and Settings > Modules sort by label instead, so
// MODULE_REGISTRY's own order doesn't drive any list.
const SETUP_MODULE_ORDER: ModuleKey[] = ["HOME", "VEHICLES", "INVENTORY", "WEALTH", "TRAVEL"];

export function SetupForm({
  setupTokenRequired = false,
  suggestedCurrency,
}: {
  setupTokenRequired?: boolean;
  /** The currency of the browser's region, or "" when there is no clear match. */
  suggestedCurrency: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(setupAdmin, null);
  const [showPassword, setShowPassword] = useState(false);

  const currency = state?.values?.currency ?? suggestedCurrency;

  return (
    <form action={formAction} className="space-y-4">
      {setupTokenRequired && (
        <div className="space-y-1">
          <label htmlFor="setupToken" className="text-sm font-medium">
            Setup token
          </label>
          <input
            id="setupToken"
            name="setupToken"
            type="password"
            required
            autoComplete="off"
            className={inputClass}
          />
          <p className="text-xs text-muted">
            The value of SETUP_TOKEN from your server&apos;s environment.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium">
          Your name
        </label>
        <input
          id="name"
          name="name"
          required
          autoComplete="name"
          className={inputClass}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          className={inputClass}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="password" className="text-sm font-medium">
          Password
        </label>
        <input
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          required
          minLength={8}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={inputClass}
        />
        <p className="text-xs text-muted">At least 8 characters.</p>
        <label className="flex min-h-11 w-fit items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => {
              setShowPassword(event.target.checked);
            }}
            className="size-4 rounded border-border accent-accent"
          />
          Show password
        </label>
      </div>

      <div className="space-y-1">
        <label htmlFor="currency" className="text-sm font-medium">
          Currency
        </label>
        {/* #361 — a form reset restores a select to its first render's value, so remount it with the echoed one. */}
        <CurrencySelect key={currency} name="currency" required defaultValue={currency} />
        <p className="text-xs text-muted">New records start in this currency. You can change it later in Settings.</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What would you like to track?</legend>
        <p className="text-xs text-muted">
          Enable any extra modules now, or turn them on later from Settings. Records in every
          module are visible to your whole household, not just the person who added them.
        </p>
        <label className={`flex items-start gap-3 rounded-lg border border-border px-3 py-2 ${dimmedClass}`}>
          <input
            type="checkbox"
            checked
            disabled
            aria-label="Document management (always enabled)"
            className="mt-0.5 size-4 rounded border-border accent-accent"
          />
          <span>
            <span className="flex items-center gap-2 text-sm font-medium">
              <FileText size={16} />
              Document management
            </span>
            <span className="text-xs text-muted">
              Contracts, warranties, and documents are always included — not optional.
            </span>
          </span>
        </label>
        {SETUP_MODULE_ORDER.map((key) => {
          const { label, description, icon: Icon } = MODULE_REGISTRY[key];
          return (
            <label
              key={key}
              className="flex items-start gap-3 rounded-lg border border-border px-3 py-2"
            >
              <input
                type="checkbox"
                name="modules"
                value={key}
                className="mt-0.5 size-4 rounded border-border accent-accent"
              />
              <span>
                <span className="flex items-center gap-2 text-sm font-medium">
                  <Icon size={16} />
                  {label}
                </span>
                <span className="text-xs text-muted">{description}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">AI assistant (optional)</legend>
        <label className="flex items-start gap-3 rounded-lg border border-border px-3 py-2">
          <input
            type="checkbox"
            name="assistant"
            className="mt-0.5 size-4 rounded border-border accent-accent"
          />
          <span>
            <span className="flex items-center gap-2 text-sm font-medium">
              <Bot size={16} />
              Turn on the AI assistant
            </span>
            <span className="text-xs text-muted">
              A chat panel that answers questions about your household&apos;s records, using an AI
              provider and key you choose next. It stays off if you leave this unticked, and you
              can change it later in Settings.
            </span>
          </span>
        </label>
      </fieldset>

      <FormMessage attempt={state} error={state?.error} success={state?.success} />

      <SubmitButton className="w-full" pendingText="Creating account…">
        Create admin account
      </SubmitButton>
    </form>
  );
}
