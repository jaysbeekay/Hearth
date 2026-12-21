import { createHash } from "node:crypto";

// SFTP host key fingerprints (#710), kept apart from sftp.ts so the settings
// action can check one without loading the SSH client.

/** A host key's fingerprint as `ssh-keygen -lf` prints it: SHA256:<base64>. */
export function hostKeyFingerprint(key: Buffer): string {
  return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

/**
 * One fingerprint in that form, with or without the prefix or padding. A
 * SHA256 digest in base64 has one "=" of padding, so only one is dropped and
 * anything longer stays invalid (#739).
 */
export function normaliseFingerprint(value: string): string {
  const trimmed = value.trim().replace(/^sha256:/i, "").replace(/=$/, "");
  return trimmed ? `SHA256:${trimmed}` : "";
}

/** A fingerprint in normalised form: SHA256: and 43 base64 characters. */
export const SHA256_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

/**
 * The saved value: one or more fingerprints separated by commas or spaces. A
 * server has a key of each type (ed25519, ECDSA, RSA) and the client picks
 * which one it is shown, so saving all of them is the safe choice (#710
 * review). Anything that isn't a SHA256 fingerprint lands in `invalid`, and
 * so does a value of separators alone: only a blank value means "unset",
 * since sftp.ts accepts any host key then (#739).
 */
export function parseFingerprints(value: string): { fingerprints: string[]; invalid: string[] } {
  const fingerprints: string[] = [];
  const invalid: string[] = [];
  const tokens = value.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0 && value.trim()) return { fingerprints, invalid: [value.trim()] };
  for (const token of tokens) {
    const normalised = normaliseFingerprint(token);
    if (SHA256_FINGERPRINT.test(normalised)) fingerprints.push(normalised);
    else invalid.push(token);
  }
  return { fingerprints, invalid };
}
