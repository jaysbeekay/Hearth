// #943 — an empty Due list on the dashboard names what comes next, as Upcoming
// does, counted in the household's day across a year boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setModuleEnabled, setupTestDb } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: vi.fn(), usePathname: vi.fn(), useSearchParams: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "viewer", role: "MEMBER" } })) }));
vi.mock("@/components/TakePhotoButton", () => ({ TakePhotoButton: () => null }));

const db = setupTestDb();
const { setAppSetting } = await import("@/lib/appSettings");
const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 31 Dec in UTC, already 1 Jan 2027 in the household's time zone.
  vi.setSystemTime(new Date("2026-12-31T20:00:00.000Z"));
  await setAppSetting("household.timezone", "Australia/Sydney");
});

afterEach(() => {
  vi.useRealTimers();
});

async function addContract(title: string, endDate: string) {
  const { id: createdById } = await createTestUser();
  return db.prisma.contract.create({
    data: { title, category: "OTHER", provider: "Provider", createdById, endDate: new Date(`${endDate}T00:00:00.000Z`) },
  });
}

const render = async () => renderToStaticMarkup(await DashboardPage());

describe("the dashboard's empty Due list", () => {
  it("names the next dated entry and links to its record", async () => {
    await addContract("Later policy", "2027-09-01");
    const car = await addContract("Car policy", "2027-06-01");
    const html = await render();
    expect(html).toContain("Nothing due.");
    expect(html).toMatch(new RegExp(`Next is <a [^>]*href="/contracts/${car.id}"[^>]*>Car policy</a> on 1 Jun 2027\\.`));
    expect(html).not.toContain("Later policy</a> on");
  });

  it("finds it across the new year from late December", async () => {
    vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
    await addContract("Car policy", "2027-06-01");
    expect(await render()).toMatch(/Next is <a [^>]*>Car policy<\/a> on 1 Jun 2027\./);
  });

  it("passes over a Snoozed record", async () => {
    const snoozed = await addContract("Snoozed policy", "2027-01-20");
    // Due soon on the household's 1 Jan, and Snoozed until the 15th.
    await db.prisma.contract.update({
      where: { id: snoozed.id },
      data: { snoozedUntil: new Date("2027-01-15T00:00:00.000Z"), snoozedFor: "contract:2027-01-20:" },
    });
    await addContract("Car policy", "2027-06-01");
    const html = await render();
    expect(html).toContain("Nothing due.");
    expect(html).not.toContain("Snoozed policy</a>");
    expect(html).toMatch(/Next is <a [^>]*>Car policy<\/a> on 1 Jun 2027\./);
  });

  it("names only Due entries, never a Trip under way or ahead", async () => {
    await setModuleEnabled("TRAVEL", true);
    const { id: createdById } = await createTestUser();
    const trip = await db.prisma.trip.create({ data: { title: "Holiday", createdById } });
    const stay = (title: string, startDate: string, endDate: string) =>
      db.prisma.tripSegment.create({
        data: { tripId: trip.id, type: "LODGING", title, startDate: new Date(`${startDate}T00:00:00.000Z`), endDate: new Date(`${endDate}T00:00:00.000Z`) },
      });
    // One began last week and is still going; one starts next month.
    await stay("Beach hotel", "2026-12-26", "2027-01-05");
    await stay("City hotel", "2027-02-01", "2027-02-03");
    await addContract("Car policy", "2027-06-01");
    const html = await render();
    expect(html).not.toContain("hotel</a> on");
    expect(html).toMatch(/Next is <a [^>]*>Car policy<\/a> on 1 Jun 2027\./);
  });

  it("stays as it was with no dated records", async () => {
    const html = await render();
    expect(html).toContain("Nothing due.");
    expect(html).not.toContain("Next is");
  });

  it("says nothing about what's next while something is due", async () => {
    // Ends on the household's today.
    await addContract("Due policy", "2027-01-01");
    await addContract("Car policy", "2027-06-01");
    const html = await render();
    expect(html).not.toContain("Nothing due.");
    expect(html).not.toContain("Next is");
  });
});
