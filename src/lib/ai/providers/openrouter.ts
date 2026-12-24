import { errorReply, replyForError, PROVIDER_TIMEOUT_MS, type ProviderCall } from "@/lib/ai/providers/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

// OpenRouter mirrors OpenAI's chat/completions shape. PDF support depends on
// the routed model, so this sends the "file" content-part OpenRouter
// documents for PDF-capable models; images use the standard image_url part.
export const callOpenRouter: ProviderCall = async ({ apiKey, model, buffer, mimeType, prompt }) => {
  const data = buffer.toString("base64");
  const contentBlock =
    mimeType === "application/pdf"
      ? { type: "file", file: { filename: "document.pdf", file_data: `data:${mimeType};base64,${data}` } }
      : { type: "image_url", image_url: { url: `data:${mimeType};base64,${data}` } };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await aiProviderFetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: [contentBlock, { type: "text", text: prompt }] }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return await errorReply(res);

    const json = (await res.json()) as {
      error?: { code?: number };
      choices?: { error?: { code?: number }; message?: { content?: string } }[];
    };
    const choice = json.choices?.[0];
    // An error from the routed model can come with a 200.
    const error = json.error ?? choice?.error;
    if (error) return replyForError(Number(error.code), JSON.stringify(error));
    if (!choice) return null;
    return choice.message?.content ?? "";
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};
