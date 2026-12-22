import { domainToASCII } from "node:url";
import type { AddressObject, EmailAddress, ParsedMail } from "mailparser";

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

/**
 * The most recent messages skipped by the allowed-senders list, newest
 * first, shown in Settings so a real sender caught by a mistyped list can be
 * found and marked unread again (#711 review).
 */
export const RECENT_SKIPPED_KEY = "emailIngest.recentSkipped";
export const MAX_RECENT_SKIPPED = 10;
const MAX_SKIPPED_FROM_LENGTH = 200;

export interface SkippedMessage {
  from: string;
  at: string;
}

function isSkippedMessage(value: unknown): value is SkippedMessage {
  if (typeof value !== "object" || value === null) return false;
  const { from, at } = value as Record<string, unknown>;
  return typeof from === "string" && typeof at === "string";
}

/** The saved skipped messages, or an empty list. */
export function parseRecentSkipped(value: string): SkippedMessage[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(isSkippedMessage).slice(0, MAX_RECENT_SKIPPED) : [];
  } catch {
    return [];
  }
}

/** Adds a skipped message to the front of the list, keeping it bounded. */
export function addRecentSkipped(recent: SkippedMessage[], from: string, at: string): SkippedMessage[] {
  const entry = { from: from.slice(0, MAX_SKIPPED_FROM_LENGTH), at };
  return [entry, ...recent].slice(0, MAX_RECENT_SKIPPED);
}

/**
 * Splits a comma or space separated list into entries. A value of separators
 * alone comes back as one entry, which invalidSenderEntries reports, rather
 * than as the empty list that allows everyone (#739 sweep).
 */
export function parseAllowedSenders(value: string): string[] {
  const entries = value.split(/[\s,;]+/).filter(Boolean);
  if (entries.length === 0 && value.trim()) return [value.trim()];
  return entries.map((entry) => canonicalSender(entry) ?? entry);
}

/** The entries that aren't an address or "@domain"; they never match. */
export function invalidSenderEntries(entries: string[]): string[] {
  return entries.filter((entry) => canonicalSender(entry) !== entry);
}

/**
 * Every address in a From header, including the members of a group such as
 * "Team: a@x.example, b@y.example;", which mailparser keeps under `group`
 * rather than `address` (#735).
 */
export function fromHeaderAddresses(from: AddressObject | undefined): string[] {
  const flatten = (entries: EmailAddress[]): string[] =>
    entries.flatMap((entry) => [...(entry.address ? [entry.address] : []), ...flatten(entry.group ?? [])]);
  return flatten(from?.value ?? []);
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
