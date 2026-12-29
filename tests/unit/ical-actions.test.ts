// #768 review: without APP_URL, Settings hides "Create calendar feed" (#760),
// and the action refuses too, so a stray submit can't replace a working
// feed's token with one there's no URL for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { hashToken } from "@/lib/crypto";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
const { auth } = await import("@/lib/auth");
const { generateIcalToken } = await import("@/lib/actions/ical");

let userId: string;
beforeEach(async () => {
  const user = await createTestUser();
  userId = user.id;
  await db.prisma.user.update({ where: { id: userId }, data: { icalTokenHash: hashToken("working-feed") } });
  vi.mocked(auth).mockResolvedValue({ user: { id: userId, role: "ADMIN" } } as never);
});
afterEach(() => vi.unstubAllEnvs());

const storedHash = async () => (await db.prisma.user.findUniqueOrThrow({ where: { id: userId } })).icalTokenHash;

describe("generateIcalToken", () => {
  it("refuses, and keeps the working feed, when APP_URL isn't set", async () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("RENDER_EXTERNAL_URL", "");
    const result = await generateIcalToken();
    expect(result?.error).toContain("Set APP_URL");
    expect(result?.token).toBeUndefined();
    expect(await storedHash()).toBe(hashToken("working-feed"));
  });

  it("replaces the token when APP_URL is set", async () => {
    vi.stubEnv("APP_URL", "https://hearth.example.com");
    const result = await generateIcalToken();
    expect(result?.token).toBeTruthy();
    expect(await storedHash()).toBe(hashToken(result!.token!));
  });
});
