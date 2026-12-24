import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getOllamaConfig, getAppSetting, isAppSettingSet, isOllamaConfigured } from "@/lib/appSettings";
import { getExtractionCapabilities } from "@/lib/documents/textExtraction";
import { ExtractionCapabilitiesCard } from "@/components/ExtractionCapabilitiesCard";
import { saveOllamaSettings } from "@/lib/actions/app-settings";
import { OllamaForm } from "@/components/AppSettingsForms";
import { AiSettingsForm } from "@/components/AiSettingsForm";
import { ChatSettingsForm } from "@/components/ChatSettingsForm";
import { AssistantEnabledToggle } from "@/components/AssistantEnabledToggle";
import { getAssistantAvailability } from "@/lib/assistant/enablement";
import { bannerClass } from "@/lib/ui";
import { SaveChangesGroup } from "@/components/SaveChangesGroup";
import type { AiProviderId } from "@/lib/ai/types";
import { BackLink } from "@/components/BackLink";
import { SETTINGS_ROUTES, settingsBackLink } from "@/lib/routeLabels";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { sectionHeadingClass } from "@/lib/ui";

export const metadata: Metadata = { title: SETTINGS_ROUTES.ai.label };

// #363 — the AI half of the old System settings page: what reads uploaded
// documents locally, and the optional local and cloud AI that can help.
export default async function AiSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string }>;
}) {
  const session = await auth();
  if (session?.user.role !== "ADMIN") redirect("/settings");

  const [
    ollama,
    aiProvider,
    aiModel,
    chatProvider,
    chatModel,
    aiApiKeyIsSet,
    chatApiKeyIsSet,
    extractionCapabilities,
    ollamaConfigured,
    assistant,
    { welcome },
  ] = await Promise.all([
    getOllamaConfig(),
    getAppSetting("ai.provider"),
    getAppSetting("ai.model"),
    getAppSetting("chat.provider"),
    getAppSetting("chat.model"),
    isAppSettingSet("ai.apiKey"),
    isAppSettingSet("chat.apiKey"),
    getExtractionCapabilities(),
    isOllamaConfigured(),
    getAssistantAvailability(),
    searchParams,
  ]);

  return (
    <PageShell width="form">
      <div>
        <BackLink {...settingsBackLink(SETTINGS_ROUTES.ai)} />
        <h1 className="text-2xl font-medium">{SETTINGS_ROUTES.ai.label}</h1>
        <p className="mt-1 text-sm text-muted">
          Hearth reads documents on this server first. Nothing goes to a cloud AI unless you add
          a key here.
        </p>
      </div>

      {/* Arrived here from first-run setup with the assistant ticked. */}
      {welcome === "assistant" && (
        <div role="status" className={bannerClass("neutral")}>
          Last step: choose the AI provider for your assistant under{" "}
          <a href="#ai-assistant" className="underline">
            AI Assistant
          </a>
          , or skip this and set it up later.
        </div>
      )}

      <Card as="section" className="space-y-4">
        <div>
          <h2 className={sectionHeadingClass()}>Document text extraction</h2>
          <p className="text-xs text-muted mt-0.5">
            Local tools this server uses to read uploaded documents before any AI is involved
          </p>
        </div>
        <ExtractionCapabilitiesCard
          capabilities={extractionCapabilities}
          aiKeySet={aiApiKeyIsSet && Boolean(aiProvider)}
          ollamaConfigured={ollamaConfigured}
        />
      </Card>

      <SaveChangesGroup>
        <Card as="section" className="space-y-4">
          <div>
            <h2 className={sectionHeadingClass()}>Local AI (Ollama)</h2>
            <p className="text-xs text-muted mt-0.5">
              Sent the text of a document, not the file, in the same cases as AI document extraction
              below, when that isn&apos;t set up or gives no answer
            </p>
          </div>
          <OllamaForm action={saveOllamaSettings} current={{ baseUrl: ollama.baseUrl, model: ollama.model }} />
        </Card>

        <Card as="section" className="space-y-4">
          <div>
            <h2 className={sectionHeadingClass()}>AI document extraction</h2>
            <p className="text-xs text-muted mt-0.5">
              Add your own API key to have an AI provider fill in what Hearth&apos;s own rules miss, for
              the whole household. Without one, nothing is sent to a cloud AI.
            </p>
            <div className="mt-3 text-sm">
              <p>When someone scans a document, the whole file is sent to your provider if:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li>Hearth&apos;s rules found fewer than two details</li>
                <li>a contract, warranty or lease has no end date</li>
                <li>
                  the title or description is missing. The rules never find one for a contract, item,
                  trip booking, service record or maintenance record, so those are always sent.
                </li>
              </ul>
              <p className="mt-2">
                Opening the Inbox scans the documents waiting there. Hearth saves each answer until the
                document is filed or discarded, so it&apos;s sent once for each type you try. It&apos;s
                sent again if the request to your provider failed, or if you choose Repeat scan. Your
                provider may charge each time.
              </p>
            </div>
          </div>
          <AiSettingsForm
            provider={(aiProvider || null) as AiProviderId | null}
            model={aiModel || null}
            apiKeyIsSet={aiApiKeyIsSet}
          />
        </Card>

        <Card as="section" id="ai-assistant" className="scroll-mt-8 space-y-4">
          <div>
            <h2 className={sectionHeadingClass()}>AI Assistant</h2>
            <p className="text-xs text-muted mt-0.5">
              Bring your own API key to enable an assistant that can answer questions using the
              household&apos;s own data — contracts, warranties, trips, vehicles, properties,
              inventory and wealth. It can also propose creating or updating a contract or warranty, but
              nothing is ever written without the requesting member&apos;s explicit confirmation
              first. Configure a different provider/model here than document extraction if you like
              — the two are independent.
            </p>
          </div>
          <AssistantEnabledToggle
            enabled={assistant.enabled}
            configured={assistant.configured}
          />
          <ChatSettingsForm
            provider={(chatProvider || null) as AiProviderId | null}
            model={chatModel || null}
            apiKeyIsSet={chatApiKeyIsSet}
          />
        </Card>
      </SaveChangesGroup>
    </PageShell>
  );
}
