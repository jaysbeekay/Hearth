import { domainToASCII } from "node:url";
import type { ParsedMail } from "mailparser";

export type IngestibleAttachment = {
  filename: string;
  contentType: string;
  content: Buffer;
};

export function getIngestibleAttachments(parsed: ParsedMail): IngestibleAttachment[] {
  return parsed.attachments.flatMap((attachment) => {
    if (!(attachment.content instanceof Buffer) || attachment.content.length === 0) return [];
    return [{
      filename: attachment.filename || "attachment",
      contentType: attachment.contentType,
      content: attachment.content,
    }];
  });
}

// #711 — optional allowlist for who may mail documents in. Entries are full
// addresses or "@domain" (that exact domain, not its subdomains). This checks
// the From address, which a sender can forge, so it stops strangers filling
// the Inbox, not a determined attacker.
const LOCAL_PART = /^[^@\s<>()[\]\\,;:"]+$/;
const DOMAIN = /^(?!-)[a-z0-9-]+(?<!-)(\.(?!-)[a-z0-9-]+(?<!-))+$/;

/**
 * Lower case, with the domain in its ASCII (punycode) form, so an entry and
 * an address match whichever way the domain was written. Null when it isn't
 * a plain address or @domain.
 */
function canonicalSender(value: string): string | null {
  const at = value.lastIndexOf("@");
  if (at === -1) return null;
  const local = value.slice(0, at);
  const domain = domainToASCII(value.slice(at + 1).toLowerCase());
  if (!domain || !DOMAIN.test(domain)) return null;
  if (local && !LOCAL_PART.test(local)) return null;
  return `${local.toLowerCase()}@${domain}`;
}

/** The last message skipped by the allowed-senders list, shown in Settings. */
export const LAST_SKIPPED_KEY = "emailIngest.lastSkipped";

/** The saved { from, at } of the last skipped message, or null. */
export function parseLastSkipped(value: string): { from: string; at: string } | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { from, at } = parsed as Record<string, unknown>;
    return typeof from === "string" && typeof at === "string" ? { from, at } : null;
  } catch {
    return null;
  }
}

/** Splits a comma or space separated list into entries. */
export function parseAllowedSenders(value: string): string[] {
  return value.split(/[\s,;]+/).filter(Boolean).map((entry) => canonicalSender(entry) ?? entry);
}

/** The entries that aren't an address or "@domain"; they never match. */
export function invalidSenderEntries(entries: string[]): string[] {
  return entries.filter((entry) => canonicalSender(entry) !== entry);
}

/**
 * An empty list allows everyone. Every From address must be allowed, so a
 * second address can't ride along with an allowed first one.
 */
export function isSenderAllowed(from: string[], allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  if (from.length === 0) return false;
  return from.every((raw) => {
    const address = canonicalSender(raw.trim());
    if (!address) return false;
    const domain = address.slice(address.lastIndexOf("@"));
    return allowed.some((entry) => (entry.startsWith("@") ? domain === entry : address === entry));
  });
}
