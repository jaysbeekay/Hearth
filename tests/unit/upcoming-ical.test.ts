// #674 — Upcoming and the iCal feed show the same events. The feed also keeps
// history. Its UIDs must never change: a calendar app would keep the event
// under the old UID and add a second one.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { HOUSEHOLD_NOW, seedDueHousehold } from "../helpers/dueHousehold";
import { hashToken } from "@/lib/crypto";
import { getDueContext } from "@/lib/appSettings";
import { getCalendarEvents } from "@/lib/calendarEvents";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb({ resetBetweenTests: false });
const { GET } = await import("@/app/api/ical/route");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(HOUSEHOLD_NOW);
  vi.stubEnv("APP_URL", "https://hearth.example.com");
  await seedDueHousehold();
  const subscriber = await createTestUser();
  await db.prisma.user.update({ where: { id: subscriber.id }, data: { icalTokenHash: hashToken("feed-token") } });
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Each event as "UID | start–end | summary | description | path", by UID. */
async function feed(): Promise<string[]> {
  const res = await GET(new NextRequest("http://localhost/api/ical?token=feed-token"));
  const text = (await res.text()).replace(/\r\n[ \t]/g, "");
  return text
    .split("BEGIN:VEVENT")
    .slice(1)
    .map((event) => {
      const value = (name: string) => event.match(new RegExp(`^${name}[^:\\r\\n]*:(.*?)\\r?$`, "m"))?.[1] ?? "";
      const path = new URL(value("URL")).pathname;
      return [value("UID"), `${value("DTSTART")}–${value("DTEND")}`, value("SUMMARY"), value("DESCRIPTION"), path].join(" | ");
    })
    .sort();
}

describe("Upcoming", () => {
  it("lists what's ahead, each Due date with its state", async () => {
    const ctx = await getDueContext();
    const events = await getCalendarEvents(await getEnabledModuleKeys(), ctx, "2026-12-31");
    expect(
      events.map((e) => [e.date, e.title, e.subtitle ?? "", e.entry?.state ?? "", e.endDate && e.endDate !== e.date ? `until ${e.endDate}` : "", e.href].join(" | ")),
    ).toEqual([
      "2026-11-01 | Hotel | Hobart |  | until 2026-11-02 | /travel/trip",
      "2026-11-04 | Flight home | Hobart |  |  | /travel/trip",
      "2026-11-09 | New tyres | Car |  |  | /vehicles/car",
      "2026-11-10 | Phone plan | End date · Provider | due-soon |  | /contracts/phone",
      "2026-11-13 | Gutters | Unit |  |  | /home/unit",
      "2026-11-14 | Scanned plan | End date · Provider | due-soon |  | /contracts/review",
      "2026-11-15 | Car policy | End date · Provider | later |  | /contracts/car-policy",
      "2026-11-18 | Magazine | End date · Provider | later |  | /contracts/notice-passed",
      "2026-11-20 | Gym | Last day to give notice · Provider | due-soon |  | /contracts/gym",
      "2026-11-20 | Fridge | Bosch | due-soon |  | /products/fridge",
      "2026-11-25 | Flat lease | End date · Provider | due-soon |  | /contracts/flat-lease",
      "2026-11-28 | Unit · Lease end | Sam | due-soon |  | /home/unit/rental",
      // Every type of service record, as on the Vehicle's own page.
      "2026-12-01 | Purchase receipt | Car |  |  | /vehicles/car",
      "2026-12-20 | Gym | End date · Provider |  |  | /contracts/gym",
      "2026-12-25 | Car · Service |  | later |  | /vehicles/car",
    ]);
  });
});

describe("the iCal feed", () => {
  it("lists every event, past ones too, under its stable UID", async () => {
    expect(await feed()).toEqual([
      "contract-car-policy | 20261115–20261116 | Car policy (renews) | Provider | /contracts/car-policy",
      "contract-carried-on | 20261015–20261016 | Internet (renews) | Provider | /contracts/carried-on",
      "contract-ended | 20261001–20261002 | Old loan (ends) | Provider | /contracts/ended",
      "contract-expired | 20261029–20261030 | Expired plan (expires) | Provider | /contracts/expired",
      "contract-flat-lease | 20261125–20261126 | Flat lease (ends) | Provider | /contracts/flat-lease",
      "contract-gym | 20261220–20261221 | Gym (renews) | Provider | /contracts/gym",
      "contract-gym-notice | 20261120–20261121 | Gym (last day to give notice) | Provider | /contracts/gym",
      "contract-later | 20270110–20270111 | Later plan (expires) | Provider | /contracts/later",
      "contract-notice-passed | 20261118–20261119 | Magazine (renews) | Provider | /contracts/notice-passed",
      "contract-notice-passed-notice | 20261019–20261020 | Magazine (last day to give notice) | Provider | /contracts/notice-passed",
      "contract-phone | 20261110–20261111 | Phone plan (expires) | Provider | /contracts/phone",
      "contract-review | 20261114–20261115 | Scanned plan (expires) | Provider | /contracts/review",
      // #243 — six months after Cost reviews were switched on (1 Oct), which is after it started.
      "contract-streaming-cost-review | 20270401–20270402 | Streaming (cost review) | Provider | /contracts/streaming",
      "contract-ute-rego | 20261020–20261021 | Ute registration (ends) | Provider | /contracts/ute-rego",
      "homeitem-unit-gutters | 20261113–20261114 | Gutters (Unit) |  | /home/unit",
      "homeitem-unit-past | 20260801–20260802 | Paint (Unit) |  | /home/unit",
      // No event for the Flat's own lease end: its Contract Covers it.
      "lease-house-tenancy | 20261010–20261011 | House lease ends | Kim | /home/house/rental",
      "lease-unit-tenancy | 20261128–20261129 | Unit lease ends | Sam | /home/unit/rental",
      "product-fridge | 20261120–20261121 | Fridge warranty ends | Bosch | /products/fridge",
      "product-tv | 20261020–20261021 | TV warranty ends |  | /products/tv",
      "segment-flight | 20261104T000000Z–20261105T000000Z | Flight home (Hobart) |  | /travel/trip",
      "segment-past-flight | 20261029T000000Z–20261029T000000Z | Flight out (Hobart) |  | /travel/trip",
      "segment-stay | 20261030T000000Z–20261102T000000Z | Hotel (Hobart) |  | /travel/trip",
      "vehicle-rego-car | 20261030–20261031 | Car registration expires |  | /vehicles/car",
      "vehicle-service-car | 20261225–20261226 | Car service due |  | /vehicles/car",
      "vehicleitem-car-past | 20260901–20260902 | Oil change (Car) |  | /vehicles/car",
      "vehicleitem-car-receipt | 20261201–20261202 | Purchase receipt (Car) |  | /vehicles/car",
      "vehicleitem-car-tyres | 20261109–20261110 | New tyres (Car) |  | /vehicles/car",
    ]);
  });

  it("keeps the times of a trip booking that has them", async () => {
    const booking = (id: string, startDate: Date, endDate: Date | null) =>
      db.prisma.tripSegment.create({ data: { id, tripId: "trip", type: "FLIGHT", title: id, startDate, endDate } });
    try {
      await booking("timed", new Date("2026-11-04T09:30:00Z"), new Date("2026-11-04T11:15:00Z"));
      await booking("timed-open", new Date("2026-11-05T18:00:00Z"), null);
      expect((await feed()).filter((line) => line.startsWith("segment-timed"))).toEqual([
        "segment-timed | 20261104T093000Z–20261104T111500Z | timed (Hobart) |  | /travel/trip",
        "segment-timed-open | 20261105T180000Z–20261106T180000Z | timed-open (Hobart) |  | /travel/trip",
      ]);
    } finally {
      await db.prisma.tripSegment.deleteMany({ where: { id: { in: ["timed", "timed-open"] } } });
    }
  });

  it("has every event Upcoming has, on the same day", async () => {
    const ctx = await getDueContext();
    const upcoming = await getCalendarEvents(await getEnabledModuleKeys(), ctx, "2027-12-31");
    const starts = new Map((await feed()).map((line) => [line.split(" | ")[0], line.split(" | ")[1].slice(0, 8)]));
    // A stay already under way starts on its real first day in the feed, and today on Upcoming.
    const sameDay = (e: (typeof upcoming)[number]) =>
      e.id === "segment-stay" ? starts.get(e.id) === "20261030" : starts.get(e.id) === e.date.replaceAll("-", "");
    const missing = upcoming.filter((e) => !sameDay(e));
    expect(missing.map((e) => e.id)).toEqual([]);
    expect(upcoming.length).toBeGreaterThan(10);
  });
});
