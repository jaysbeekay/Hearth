"use client";

import { useActionState, useState } from "react";
import { Trash2 } from "lucide-react";
import { removeChatSettings, saveChatSettings, type ActionState } from "@/lib/actions/chatSettings";
import { testOllamaConnection } from "@/lib/actions/app-settings";
import {
  AI_PROVIDER_LABELS,
  AI_PROVIDERS_WITHOUT_API_KEY,
  type AiProviderId,
} from "@/lib/ai/types";
import { CHAT_PROVIDER_DEFAULT_MODELS } from "@/lib/ai/chat/types";
import { GroupedSubmit } from "@/components/SaveChangesGroup";
import { withConnectionErrors } from "@/lib/withConnectionErrors";
import { FormMessage } from "@/components/FormMessage";
import { ConfirmForm } from "@/components/ConfirmForm";
import { SelectWrapper, inputClass, selectClass } from "@/components/SelectWrapper";
import { TestConnectionButton } from "@/components/TestConnectionButton";
import { bannerClass, settingsActionRowClass, tapAreaClass } from "@/lib/ui";

export function ChatSettingsForm({
  provider,
  model,
  apiKeyIsSet,
}: {
  provider: AiProviderId | null;
  model: string | null;
  apiKeyIsSet: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(saveChatSettings), null);
  const configured = Boolean(provider);
  // #346 — nothing is pre-selected when no provider is saved: defaulting to
  // the first provider read as "your data is already going there".
  const [selected, setSelected] = useState<AiProviderId | "">(provider ?? "");
  const needsApiKey = selected !== "" && !AI_PROVIDERS_WITHOUT_API_KEY.includes(selected);

  return (
    <div className="space-y-4">
      <form action={formAction} data-save-group className="space-y-3">
        <div className="space-y-1">
          <label htmlFor="chatProvider" className="text-sm font-medium">
            Provider
          </label>
          <SelectWrapper>
            <select
              id="chatProvider"
              name="provider"
              defaultValue={selected}
              onChange={(e) => setSelected(e.target.value as AiProviderId | "")}
              className={selectClass}
            >
              {!configured && <option value="">Not configured (assistant off)</option>}
              {Object.entries(AI_PROVIDER_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </SelectWrapper>
        </div>

        {selected !== "" && (
          <>
            {needsApiKey ? (
              <div className="space-y-1">
                <p className={bannerClass("warning")}>
                  Your household&apos;s data will be sent to {AI_PROVIDER_LABELS[selected]} to answer questions.
                </p>
                <label htmlFor="chatApiKey" className="text-sm font-medium">
                  API key
                </label>
                <input
                  id="chatApiKey"
                  name="apiKey"
                  type="password"
                  autoComplete="off"
                  placeholder={apiKeyIsSet ? "Enter a new key to replace the saved one" : "sk-..."}
                  className={inputClass}
                />
              </div>
            ) : (
              <p className="text-xs text-muted">
                No API key needed — Ollama uses the base URL set under Local AI (Ollama) on this
                page.
              </p>
            )}

            <div className="space-y-1">
              <label htmlFor="chatModel" className="text-sm font-medium">
                Model <span className="text-muted">(optional)</span>
              </label>
              <input
                id="chatModel"
                name="model"
                defaultValue={model ?? ""}
                placeholder={CHAT_PROVIDER_DEFAULT_MODELS[selected]}
                className={inputClass}
              />
              <p className="text-xs text-muted">
                Leave blank to use the default: {CHAT_PROVIDER_DEFAULT_MODELS[selected]}
              </p>
            </div>
          </>
        )}

        <FormMessage attempt={state} error={state?.error} success={state?.success} />
        <div className={settingsActionRowClass}>
          {selected === "OLLAMA" ? (
            <TestConnectionButton action={testOllamaConnection} label="Test connection" inRow />
          ) : (
            <span />
          )}
          <GroupedSubmit state={state} show={selected !== ""}>{configured ? "Update" : "Save"}</GroupedSubmit>
        </div>
      </form>

      {configured && (
        <ConfirmForm
          action={removeChatSettings}
          confirmText="Remove your saved assistant provider settings? The assistant will be unavailable until you configure one again."
          actionLabel="Remove settings"
          className={`inline-flex items-center gap-2 text-sm text-muted hover:text-danger ${tapAreaClass}`}
        >
          <Trash2 size={16} />
          Remove
        </ConfirmForm>
      )}
    </div>
  );
}
