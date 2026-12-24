// #674 — what the dashboard's Needs attention and Search's suggestions show
// for a household with a record in every Due situation. Written against the
// callers' own queries, so moving them onto the Due record loader can't
// change a row, its order or its wording.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDb } from "../helpers/testDb";
import { HOUSEHOLD_NOW, seedDueHousehold } from "../helpers/dueHousehold";
import type { AttentionItem } from "@/lib/needsAttention";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "viewer", role: "MEMBER" } })) }));
vi.mock("@/lib/fx", async (original) => ({ ...(await original<typeof import("@/lib/fx")>()), refreshFxRates: vi.fn(async () => undefined) }));

const db = setupTestDb({ resetBetweenTests: false });
const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
const { NeedsAttentionQueue } = await import("@/components/NeedsAttentionQueue");
const { GET: suggestions } = await import("@/app/api/search/suggestions/route");

type Queue = { due: AttentionItem[]; housekeeping: AttentionItem[] };

/** The props the page hands its Needs attention queue. */
function queueOf(node: unknown): Queue | null {
  if (Array.isArray(node)) return node.map(queueOf).find(Boolean) ?? null;
  if (typeof node !== "object" || node === null || !("props" in node)) return null;
  const element = node as { type: unknown; props: { children?: unknown } };
  if (element.type === NeedsAttentionQueue) return element.props as unknown as Queue;
  return queueOf(element.props.children);
}

// The entry's state and date rather than its label, which has tests of its own.
const row = (item: AttentionItem) =>
  [item.id, item.entry ? `${item.entry.state} ${item.entry.date}` : (item.badge ?? ""), ...(item.noDocument ? ["no document"] : [])].join(" | ");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(HOUSEHOLD_NOW);
  await seedDueHousehold();
  await db.prisma.document.create({
    data: { contractId: "phone", filename: "plan.pdf", storedName: "plan.pdf", mimeType: "application/pdf", size: 1 },
  });
  await db.prisma.notificationLog.createMany({
    data: [
      { ownerType: "CONTRACT", ownerId: "phone", field: "endDate", dueDate: new Date("2026-11-10T00:00:00Z") },
      { ownerType: "PRODUCT", ownerId: "fridge", field: "warrantyEndDate", dueDate: new Date("2026-11-20T00:00:00Z") },
      { ownerType: "VEHICLE", ownerId: "car", field: "nextServiceDue", dueDate: new Date("2026-12-25T00:00:00Z") },
      { ownerType: "TENANCY", ownerId: "unit-tenancy", field: "leaseEnd", dueDate: new Date("2026-11-28T00:00:00Z") },
      // For dates that no longer count: a Covered lease end, and a Cancelled Contract.
      { ownerType: "TENANCY", ownerId: "flat-tenancy", field: "leaseEnd", dueDate: new Date("2026-11-25T00:00:00Z") },
      { ownerType: "CONTRACT", ownerId: "cancelled", field: "endDate", dueDate: new Date("2026-11-05T00:00:00Z") },
    ].map((log, i) => ({
      ...log,
      ownerType: log.ownerType as "CONTRACT",
      channel: "EMAIL" as const,
      thresholdDays: 30,
      status: "FAILED" as const,
      sentAt: new Date(Date.UTC(2026, 9, 30, 0, i)),
    })),
  });
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
});

describe("the dashboard's Needs attention", () => {
  it("lists every Due entry, then Housekeeping, in the same order", async () => {
    const queue = queueOf(await DashboardPage())!;
    expect(queue.due.map(row)).toEqual([
      // Its own dates are blank: the fixed-term registration that Covered it has ended.
      "ute-regoExpiry | overdue 2026-10-20",
      "expired-endDate | overdue 2026-10-29 | no document",
      "car-regoExpiry | overdue 2026-10-30",
      "phone-endDate | due-soon 2026-11-10",
      "review-endDate | due-soon 2026-11-14 | no document",
      "gym-noticeDeadline | due-soon 2026-11-20 | no document",
      "fridge | due-soon 2026-11-20 | no document",
      "flat-lease-endDate | due-soon 2026-11-25 | no document",
      "lease-unit-tenancy | due-soon 2026-11-28",
    ]);
    expect(queue.housekeeping.map(row)).toEqual([
      "new-end-date-carried-on | needs-new-end-date 2026-10-15",
      "lease-ended-house-tenancy | needs-new-end-date 2026-10-10",
      "failed-tenancy-unit-tenancy | Reminder failed",
      "failed-vehicle-car | Reminder failed",
      "failed-product-fridge | Reminder failed",
      "failed-contract-phone | Reminder failed",
      "review-contract-review | Needs review",
      "missing-details-warranties | ",
      "missing-details-vehicles | ",
      // Every member sees it, not only admins (#793).
      "system-reminders | Not configured",
    ]);
  });
});

describe("Search's suggestions", () => {
  it("are the top of the same queue", async () => {
    const res = await suggestions(new NextRequest("http://localhost/api/search/suggestions"));
    const { attention } = (await res.json()) as { attention: { id: string }[] };
    expect(attention.map((a) => a.id)).toEqual(["ute-regoExpiry", "expired-endDate", "car-regoExpiry"]);
  });
});
