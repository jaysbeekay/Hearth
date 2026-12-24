import { getAppSettingRaw } from "@/lib/appSettings";
import { decryptSecret } from "@/lib/crypto";
import { callAnthropic } from "@/lib/ai/providers/anthropic";
import { callGemini } from "@/lib/ai/providers/gemini";
import { callOpenAi } from "@/lib/ai/providers/openai";
import { callOllama } from "@/lib/ai/providers/ollama";
import { callOpenRouter } from "@/lib/ai/providers/openrouter";
import type { ProviderCall, ProviderReply } from "@/lib/ai/providers/types";
import { UNTRUSTED_DOCUMENT_NOTICE } from "@/lib/ai/untrustedContent";
import {
  AI_PROVIDER_DEFAULT_MODELS,
  AI_PROVIDERS_WITHOUT_API_KEY,
  type AiProviderId,
  type ByokUser,
  type ConfiguredByokUser,
} from "@/lib/ai/types";

// Cloud providers read documents directly, so this is limited to formats
// they natively accept — the same gap as local OCR applies to .doc/.docx.
const SUPPORTED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
]);

/** Whether a provider can be sent this kind of file at all. */
export function canReadDirectly(mimeType: string): boolean {
  return SUPPORTED_MIME_TYPES.has(mimeType);
}

const PROVIDER_CALLS: Record<AiProviderId, ProviderCall> = {
  ANTHROPIC: callAnthropic,
  GEMINI: callGemini,
  OPENAI: callOpenAi,
  OLLAMA: callOllama,
  OPENROUTER: callOpenRouter,
};

export function isByokConfigured(
  user: ByokUser | null | undefined,
): user is ConfiguredByokUser {
  if (!user?.aiProvider) return false;
  if (AI_PROVIDERS_WITHOUT_API_KEY.includes(user.aiProvider)) return true;
  return Boolean(user.aiApiKeyEncrypted);
}

// AI document-extraction provider/key/model is household-wide, not
// per-user — stored in app_settings alongside SMTP/S3/Ollama/etc.
export async function getByokConfig(): Promise<ByokUser> {
  const [provider, apiKeyEncrypted, model] = await Promise.all([
    getAppSettingRaw("ai.provider"),
    getAppSettingRaw("ai.apiKey"),
    getAppSettingRaw("ai.model"),
  ]);
  return {
    aiProvider: (provider as AiProviderId | null) ?? null,
    aiApiKeyEncrypted: apiKeyEncrypted,
    aiModel: model,
  };
}

// Every domain's BYOK prompt funnels through here, so the untrusted-content
// framing for the attached file lives in one place (#530).
export async function extractWithByok(
  user: ByokUser,
  buffer: Buffer,
  mimeType: string,
  prompt: string,
): Promise<ProviderReply> {
  if (!isByokConfigured(user) || !canReadDirectly(mimeType)) return undefined;

  let apiKey = "";
  try {
    if (user.aiApiKeyEncrypted) apiKey = decryptSecret(user.aiApiKeyEncrypted);
  } catch {
    // The scan still has what the built-in rules found, so it isn't failed (#798).
    console.error("[ai] couldn't read the saved document extraction key. Has ENCRYPTION_KEY changed?");
    return null;
  }
  const model = user.aiModel || AI_PROVIDER_DEFAULT_MODELS[user.aiProvider];
  const call = PROVIDER_CALLS[user.aiProvider];
  return call({ apiKey, model, buffer, mimeType, prompt: UNTRUSTED_DOCUMENT_NOTICE + prompt });
}
