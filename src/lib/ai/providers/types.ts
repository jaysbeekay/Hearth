export interface ProviderCallParams {
  apiKey: string;
  model: string;
  buffer: Buffer;
  mimeType: string;
  prompt: string;
}

/**
 * What came of asking a provider (#798): its text, or "" when it found nothing
 * or won't take the file, which asking again wouldn't change; null when the
 * request failed, so it's worth trying again; undefined when it wasn't asked.
 */
export type ProviderReply = string | null | undefined;

export type ProviderCall = (params: ProviderCallParams) => Promise<ProviderReply>;

// From the providers' API error docs (Dec 2026). A 400 is about the request,
// so the file, except for Gemini's bad key (API_KEY_INVALID) and disabled
// billing (FAILED_PRECONDITION), and a spend limit set at Anthropic.
const SETUP_400 = /API_KEY_INVALID|FAILED_PRECONDITION|specified (?:workspace )?API usage limits/i;
// A 403 or 404 is about the key or the model, except when the content policy
// refused the file, or OpenRouter's model can't take that kind of file.
const FILE_REFUSED = /policy_violation|"refusal"|"flagged_input"|No endpoints found that support/i;

/**
 * The reply an error stands for, by its status and body. A 400 it can't place
 * counts as final: trying again would send the file on every open of the
 * Inbox, and Repeat scan is there if that's wrong. The body is never logged.
 */
export function replyForError(status: number, body: string): "" | null {
  const start = body.slice(0, 5_000);
  if (status === 413 || status === 415 || status === 422) return "";
  if (status === 400) return SETUP_400.test(start) ? null : "";
  if (status === 403 || status === 404) return FILE_REFUSED.test(start) ? "" : null;
  return null;
}

/** Await this inside the caller's try: reading the body can stall or fail too. */
export async function errorReply(res: Response): Promise<"" | null> {
  return replyForError(res.status, await res.text());
}

export const PROVIDER_TIMEOUT_MS = 45_000;
