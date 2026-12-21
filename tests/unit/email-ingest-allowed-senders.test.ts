import { describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { saveEmailIngestSettings } from "@/lib/actions/app-settings";
import { getEmailIngestConfig } from "@/lib/appSettings";
import { invalidSenderEntries, isSenderAllowed, parseAllowedSenders } from "@/lib/emailIngestion/parser";

// #711 — optional allowlist of who may mail documents in.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();

describe("allowed senders", () => {
  it("allows everyone when the list is empty", () => {
    expect(isSenderAllowed(["anyone@example.com"], [])).toBe(true);
    expect(isSenderAllowed([], [])).toBe(true);
  });

  // #739 sweep: separators alone aren't an empty list, which would let
  // everyone in; they're reported as an entry that matches nothing.
  it("reports a value of separators alone instead of allowing everyone", () => {
    expect(parseAllowedSenders("  ")).toEqual([]);
    expect(parseAllowedSenders(" ,; ")).toEqual([",;"]);
    expect(invalidSenderEntries(parseAllowedSenders(",,"))).toEqual([",,"]);
  });

  it("matches whole addresses and @domains, ignoring case", () => {
    const allowed = parseAllowedSenders(" Me@Example.com, @family.example ;other@x.example ");
    expect(allowed).toEqual(["me@example.com", "@family.example", "other@x.example"]);
    expect(isSenderAllowed(["ME@example.COM"], allowed)).toBe(true);
    expect(isSenderAllowed(["kid@Family.example"], allowed)).toBe(true);
    expect(isSenderAllowed(["kid@sub.family.example"], allowed)).toBe(false);
    expect(isSenderAllowed(["x@notfamily.example"], allowed)).toBe(false);
    expect(isSenderAllowed(["someone-me@example.com"], allowed)).toBe(false);
    expect(isSenderAllowed([], allowed)).toBe(false);
    expect(isSenderAllowed(["no-at-sign"], allowed)).toBe(false);
  });

  // #711 review: a second From address can't ride along with an allowed one.
  it("needs every From address to be allowed", () => {
    const allowed = parseAllowedSenders("me@example.com");
    expect(isSenderAllowed(["me@example.com", "x@evil.example"], allowed)).toBe(false);
  });

  // #711 review: the mail parser gives Unicode domains, an admin may type
  // punycode; both are compared in punycode.
  it("matches a domain written in punycode or Unicode", () => {
    expect(isSenderAllowed(["a@bücher.example"], parseAllowedSenders("@xn--bcher-kva.example"))).toBe(true);
    expect(isSenderAllowed(["a@xn--bcher-kva.example"], parseAllowedSenders("@Bücher.example"))).toBe(true);
  });

  it("flags entries that aren't an address or @domain", () => {
    const entries = parseAllowedSenders(
      "a@b.example @b.example b.example a@b @ <a@b.example> mailto:a@b.example @*.b.example @b.example. @...",
    );
    expect(invalidSenderEntries(entries)).toEqual([
      "b.example",
      "a@b",
      "@",
      "<a@b.example>",
      "mailto:a@b.example",
      "@*.b.example",
      "@b.example.",
      "@...",
    ]);
  });

  it("saves a normalised list and refuses a bad entry without saving", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    vi.mocked(auth).mockResolvedValue({ user: { id: admin.id, role: "ADMIN" } } as never);
    const form = (allowed: string) => {
      const data = new FormData();
      data.set("emailIngestHost", "imap.example.test");
      data.set("emailIngestPort", "993");
      data.set("emailIngestAllowedSenders", allowed);
      return data;
    };

    const bad = await saveEmailIngestSettings(null, form("me@example.com, family.example"));
    expect(bad).toMatchObject({ field: "emailIngestAllowedSenders" });
    expect(bad?.error).toContain("family.example");
    expect(await db.prisma.appSetting.count()).toBe(0);

    const ok = await saveEmailIngestSettings(null, form("Me@Example.com  @family.example"));
    expect(ok?.success).toBeTruthy();
    expect((await getEmailIngestConfig()).allowedSenders).toBe("me@example.com, @family.example");
  });
});
