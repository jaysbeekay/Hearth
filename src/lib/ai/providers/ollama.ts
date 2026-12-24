import { getOllamaConfig } from "@/lib/appSettings";
import { errorReply, PROVIDER_TIMEOUT_MS, type ProviderCall } from "@/lib/ai/providers/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

// Ollama has no cloud-hosted document reader like the other BYOK providers —
// it routes through the shared local server configured in Settings > System
// (getOllamaConfig()), not a per-user API key. Only image mimeTypes are
// supported since a text-generation model can't read a PDF's bytes directly;
// PDFs fall through to the existing local-OCR extraction path instead.
export const callOllama: ProviderCall = async ({ model, buffer, mimeType, prompt }) => {
  if (!mimeType.startsWith("image/")) return undefined;

  const ollama = await getOllamaConfig();
  if (!ollama.baseUrl) return undefined;

  const data = buffer.toString("base64");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const ollamaUrl = `${ollama.baseUrl.replace(/\/$/, "")}/api/generate`;
    const res = await aiProviderFetch(ollamaUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: ollama.model || model,
        prompt,
        images: [data],
        format: "json",
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return await errorReply(res);

    const json = (await res.json()) as { response?: string };
    return json.response ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};
