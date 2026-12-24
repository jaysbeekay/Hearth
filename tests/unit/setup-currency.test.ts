// #808: first-run setup asks for the currency. It is saved as both the
// household's and the first admin's, and AUD is never assumed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";
import { prisma } from "@/lib/prisma";
import { setupAdmin } from "@/lib/actions/auth";
import { getAppSetting } from "@/lib/appSettings";
import { suggestedCurrency } from "@/lib/currencyCodes";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

setupTestDb();

function form(currency?: string, email = "ada@example.com"): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: "Ada", email, password: "correct-horse" })) data.set(key, value);
  if (currency !== undefined) data.set("currency", currency);
  return data;
}

describe("the currency at first-run setup", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is saved for the household and for the first admin", async () => {
    await setupAdmin(null, form("ZAR"));
    expect(await getAppSetting("household.currency")).toBe("ZAR");
    expect((await prisma.user.findFirstOrThrow()).preferredCurrency).toBe("ZAR");
  });

  it.each([
    ["missing", undefined, "Choose a currency."],
    ["left on the empty option", "", "Choose a currency."],
    ["not a currency", "XQQ", "Must be an ISO 4217 currency code, such as AUD or USD."],
    ["not text a currency could be", "<script>".repeat(1000), "Must be an ISO 4217 currency code, such as AUD or USD."],
    ["a real currency the app doesn't offer", "PLN", "Pick one of the listed currencies."],
  ])("is refused when it is %s, and nothing is created", async (_case, currency, error) => {
    expect(await setupAdmin(null, form(currency))).toMatchObject({ error, field: "currency" });
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.appSetting.count()).toBe(0);
  });

  it("can't be changed by a second setup attempt", async () => {
    await setupAdmin(null, form("ZAR"));
    expect(await setupAdmin(null, form("USD", "mallory@example.com"))).toEqual({ error: "Setup has already been completed." });
    expect(await getAppSetting("household.currency")).toBe("ZAR");
    expect((await prisma.user.findMany()).map((user) => [user.email, user.preferredCurrency])).toEqual([["ada@example.com", "ZAR"]]);
  });

  it("is saved once when two setups arrive together", async () => {
    await Promise.allSettled([setupAdmin(null, form("ZAR")), setupAdmin(null, form("USD", "mallory@example.com"))]);
    const users = await prisma.user.findMany();
    expect(users).toHaveLength(1);
    expect(await getAppSetting("household.currency")).toBe(users[0].preferredCurrency);
  });
});

describe("suggestedCurrency", () => {
  it.each([
    ["en-ZA,en;q=0.9", "ZAR"],
    ["de-AT", "EUR"],
    ["zh-Hant-HK, zh;q=0.8", "HKD"],
    ["en-AU;q=0.9", "AUD"],
  ])("takes the region of %s", (header, currency) => {
    expect(suggestedCurrency(header)).toBe(currency);
  });

  it.each([null, "", "en", "en,en-ZA;q=0.9", "pl-PL", "*", "not a language!", "en-001"])("suggests nothing for %s", (header) => {
    expect(suggestedCurrency(header)).toBe("");
  });
});
