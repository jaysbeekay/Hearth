import { createHash } from "node:crypto";

// SFTP host key fingerprints (#710), kept apart from sftp.ts so the settings
// action can check one without loading the SSH client.

/** A host key's fingerprint as `ssh-keygen -lf` prints it: SHA256:<base64>. */
export function hostKeyFingerprint(key: Buffer): string {
  return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

/** The saved fingerprint in the same form, or "" when none is set. */
export function normaliseFingerprint(value: string): string {
  const trimmed = value.trim().replace(/=+$/, "");
  if (!trimmed) return "";
  return trimmed.startsWith("SHA256:") ? trimmed : `SHA256:${trimmed}`;
}

/** A fingerprint in normalised form: SHA256: and 43 base64 characters. */
export const SHA256_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
