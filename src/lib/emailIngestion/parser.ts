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
// addresses or "@domain". This checks the From address, which a sender can
// forge, so it stops strangers filling the Inbox, not a determined attacker.
const SENDER_ENTRY = /^[^@\s,;]*@[^@\s,;]+\.[^@\s,;]+$/;

/** Splits a comma/space separated list into lower-case entries. */
export function parseAllowedSenders(value: string): string[] {
  return value.split(/[\s,;]+/).map((entry) => entry.toLowerCase()).filter(Boolean);
}

/** The entries that aren't an address or "@domain". */
export function invalidSenderEntries(entries: string[]): string[] {
  return entries.filter((entry) => !SENDER_ENTRY.test(entry));
}

/** An empty list allows everyone. */
export function isSenderAllowed(from: string | null, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  if (!from) return false;
  const address = from.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  const domain = at === -1 ? "" : address.slice(at);
  return allowed.some((entry) => (entry.startsWith("@") ? domain === entry : address === entry));
}
