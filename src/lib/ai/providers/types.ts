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

// A 400 is also how some providers report a problem with the key, the account
// or the chosen model. Those can be put right, so they aren't about the file.
const SETUP_PROBLEM =
  /api[ _-]?key|credit|billing|quota|FAILED_PRECONDITION|location is not supported|valid model|model_not_found|model[^"]{0,80}(?:not found|not exist)/i;

/** The reply an error response stands for. Its body is never logged. */
export async function errorReply(res: Response): Promise<"" | null> {
  if ([413, 415, 422].includes(res.status)) return "";
  if (res.status !== 400) return null;
  return SETUP_PROBLEM.test((await res.text()).slice(0, 5_000)) ? null : "";
}

export const PROVIDER_TIMEOUT_MS = 45_000;
