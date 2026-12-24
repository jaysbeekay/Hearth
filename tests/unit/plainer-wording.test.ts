// #820 — the words people see: Registration, Policy number, Name and others.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { createTestUser, setModuleEnabled, setupTestDb } from "../helpers/testDb";

const { session } = vi.hoisted(() => ({ session: { userId: "" } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/settings", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()), cookies: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: session.userId, role: "ADMIN" } })),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

const db = setupTestDb();
const { CATEGORY_LABELS, contractNumberLabel } = await import("@/lib/utils");
const { RecordMeta } = await import("@/components/RecordMeta");
const { ReminderThresholdsField } = await import("@/components/ReminderThresholdsField");
const { vehicleSchema } = await import("@/lib/validation/vehicles");
const { getCalendarEvents } = await import("@/lib/calendarEvents");
const { GET: exportVehicles } = await import("@/app/api/export/vehicles/route");
const { GET: search } = await import("@/app/api/search/route");
const { default: SettingsPage } = await import("@/app/(app)/settings/page");

beforeEach(async () => {
  session.userId = (await createTestUser({ role: "ADMIN" })).id;
});

describe("contractNumberLabel", () => {
  it("is Policy number for the insurance Categories and Contract number for the rest", () => {
    const policies = Object.keys(CATEGORY_LABELS).filter((category) => contractNumberLabel(category) === "Policy number");
    expect(policies.sort()).toEqual(["CAR_INSURANCE", "HEALTH_INSURANCE", "HOME_INSURANCE", "LIFE_INSURANCE", "STRATA_INSURANCE"]);
    expect(contractNumberLabel("UTILITY")).toBe("Contract number");
    expect(contractNumberLabel(undefined)).toBe("Contract number");
  });
});

describe("labels", () => {
  it("names strata insurance plainly", () => {
    expect(CATEGORY_LABELS.STRATA_INSURANCE).toBe("Strata / body corporate insurance");
  });

  it("spells out the default reminder thresholds", () => {
    const render = (householdDefault: string) =>
      renderToStaticMarkup(createElement(ReminderThresholdsField, { defaultValue: null, householdDefault }));
    expect(render("30,14,7,1")).toContain("Default (30, 14, 7 and 1 days before)");
    expect(render("1")).toContain("Default (1 day before)");
    // Only whole days count, as in the hint below the choices.
    expect(render("30,1.5")).toContain("Default (30 days before)");
    expect(render("soon")).toContain("Default (no reminders)");
  });

  it("says a one-person household's record is visible to the whole household", () => {
    const now = new Date("2026-12-01T00:00:00.000Z");
    const render = (memberCount: number) =>
      renderToStaticMarkup(createElement(RecordMeta, { createdByName: "Ada", creatorRemoved: false, createdAt: now, updatedAt: now, memberCount }));
    expect(render(1)).toContain("Visible to your whole household");
    expect(render(3)).toContain("Visible to all 3 household members");
  });

  it("calls a vehicle's label its name", () => {
    expect(vehicleSchema.safeParse({ label: "" }).error?.issues[0].message).toBe("Name is required");
  });

  it("says two-factor needs server setup without an encryption key", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    const html = renderToStaticMarkup(await SettingsPage());
    vi.unstubAllEnvs();
    expect(html).toContain("Needs server setup");
    expect(html).not.toContain("Not available");
  });
});

describe("Registration", () => {
  beforeEach(async () => {
    await setModuleEnabled("VEHICLES", true);
    await db.prisma.vehicle.create({
      data: {
        label: "Hatch",
        regoExpiry: new Date("2027-01-10T00:00:00.000Z"),
        createdById: session.userId,
        items: { create: { type: "SERVICE", title: "Oil change", date: new Date("2026-11-01T00:00:00.000Z") } },
      },
    });
  });

  it("is the word on Upcoming, badge included", async () => {
    const [event] = await getCalendarEvents(new Set(["VEHICLES"]), { today: "2026-12-20", defaultReminderDays: "30" }, "2027-01-31");
    expect(event.title).toBe("Hatch — Registration");
    expect(event.entry?.label).toBe("Registration due 10 Jan 2027");
  });

  it("is in the vehicle CSV's headers, with the other columns unchanged", async () => {
    const csv = await (await exportVehicles(new NextRequest("http://localhost/api/export/vehicles"))).text();
    expect(csv.split("\n")[0]).toBe(
      "Vehicle,Type,Title,Provider,Date,Cost,Currency,Archived,Registration expiry,Registration expiry (own date),Insurance expiry,Insurance expiry (own date)",
    );
  });

  it("is still found by searching for rego", async () => {
    await db.prisma.contract.create({
      data: { title: "Plates 2027", category: "REGISTRATION", provider: "Transport", createdById: session.userId },
    });
    const body = await (await search(new NextRequest("http://localhost/api/search?q=rego"))).json();
    expect(JSON.stringify(body)).toContain("Plates 2027");
  });
});

it("shows a matched contract number in Search without the № sign", async () => {
  await db.prisma.contract.create({
    data: { title: "Car policy", category: "CAR_INSURANCE", provider: "Sanlam", contractNumber: "POL-4837", createdById: session.userId },
  });
  const body = JSON.stringify(await (await search(new NextRequest("http://localhost/api/search?q=4837"))).json());
  expect(body).toContain("Sanlam · POL-4837");
  expect(body).not.toContain("№");
});
