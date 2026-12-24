// #827 — a scan that didn't happen must not read like one that found nothing.

function inAbout(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return minutes === 1 ? "in about a minute" : `in about ${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "in about an hour" : `in about ${hours} hours`;
}

/** What to say when the scan request failed; no response means it never got an answer. */
export function scanFailureMessage(res?: Pick<Response, "status" | "headers">): string {
  if (res?.status !== 429) return "Couldn't scan this document. Scan again, or fill in the fields yourself.";
  const seconds = Number(res.headers.get("Retry-After"));
  const when = seconds > 0 ? inAbout(seconds) : "shortly";
  return `Not scanned: too many documents were scanned just now. Scan again ${when}, or fill in the fields yourself.`;
}

/**
 * A repeat scan's fields, with what the person typed kept over them, and not
 * marked as auto-filled. `wasAutoFilled` is true for what the last scan filled
 * in, which the new one replaces, and false for a field the person edited since,
 * which stays as they left it, even blank. Any other field counts as typed when
 * it no longer holds its starting value.
 */
export function keepTyped<F extends object, A extends object>(
  current: F,
  untouched: F,
  scanned: F,
  autoFilled: A,
  wasAutoFilled: Partial<A> = {},
): { values: F; autoFilled: A } {
  const before = new Map<string, unknown>(Object.entries(untouched));
  const scannedBefore = new Map<string, unknown>(Object.entries(wasAutoFilled));
  const typed = Object.entries(current).filter(([key, value]) => {
    const filledByScan = scannedBefore.get(key);
    if (filledByScan !== undefined) return filledByScan === false;
    return value !== "" && value !== before.get(key);
  });
  return {
    values: { ...scanned, ...Object.fromEntries(typed) },
    autoFilled: { ...autoFilled, ...Object.fromEntries(typed.map(([key]) => [key, false])) },
  };
}
