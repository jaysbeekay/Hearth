// #819 — an empty Upcoming names the next event and links to the range that
// shows it, counted in the household's day across a year boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "viewer", role: "MEMBER" } })) }));
vi.mock("@/components/CalendarSubscribeButton", () => ({ CalendarSubscribeButton: () => null }));

const db = setupTestDb();
const { setAppSetting } = await import("@/lib/appSettings");
const { default: CalendarPage } = await import("@/app/(app)/calendar/page");

// 31 Dec in UTC, already 1 Jan 2027 in the household's time zone.
const NOW = new Date("2026-12-31T20:00:00.000Z");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await setAppSetting("household.timezone", "Australia/Sydney");
});

afterEach(() => {
  vi.useRealTimers();
});

async function addContract(title: string, endDate: string) {
  const { id: createdById } = await createTestUser();
  await db.prisma.contract.create({
    data: { title, category: "OTHER", provider: "Provider", createdById, endDate: new Date(`${endDate}T00:00:00.000Z`) },
  });
}

async function render(horizon?: string) {
  return renderToStaticMarkup(await CalendarPage({ searchParams: Promise.resolve({ horizon }) }));
}

describe("an empty Upcoming", () => {
  it("names the first event and links to the shortest range that shows it", async () => {
    await addContract("Later policy", "2027-06-01");
    // Past the 30-day range: 31 days from 1 Jan.
    await addContract("Car policy", "2027-02-01");
    const html = await render();
    expect(html).toContain("Nothing coming up in the next 30 days.");
    expect(html).toContain("Next is Car policy on 1 Feb 2027.");
    expect(html).toContain('href="/calendar?horizon=60"');
    expect(html).toContain("Show the next 60 days");
    expect(await render("60")).not.toContain("Nothing coming up");
  });

  it("counts from the household's day at the edge of a range", async () => {
    // 60 days from 1 Jan in Sydney, though 61 from 31 Dec in UTC.
    await addContract("Sixty days off", "2027-03-02");
    expect(await render()).toContain("Show the next 60 days");
  });

  it("finds the next event across the new year from late December", async () => {
    vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
    await addContract("Car policy", "2027-02-01");
    const html = await render();
    expect(html).toContain("Next is Car policy on 1 Feb 2027.");
    expect(html).toContain("Show the next 60 days");
  });

  it("opens a range of its own for an event past the longest one", async () => {
    await addContract("Far policy", "2027-07-20");
    const html = await render("90");
    expect(html).toContain("Show the next 200 days");
    const wide = await render("200");
    expect(wide).toContain("Far policy");
    expect(wide).toContain("200 days</a>");
  });

  it("says only that nothing is coming up when nothing is dated", async () => {
    const html = await render();
    expect(html).toContain("Nothing coming up in the next 30 days.");
    expect(html).not.toContain("Next is");
  });

  it.each(["0", "-5", "1.5", "abc", "999999999"])("treats horizon=%s as the default range", async (horizon) => {
    expect(await render(horizon)).toContain("Nothing coming up in the next 30 days.");
  });
});
