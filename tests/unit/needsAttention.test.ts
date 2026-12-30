import { describe, expect, it } from "vitest";
import {
  buildContractAttentionItems,
  buildInboxItem,
  buildMissingDetailsItems,
  buildReminderFailureItems,
  buildReminderNudgeItem,
  buildTenancyAttentionItems,
  buildVehicleAttentionItems,
  buildWarrantyAttentionItems,
  groupAttentionItems,
  type AttentionItem,
} from "@/lib/needsAttention";
import { addDays, type DueContext, type DueEntry } from "@/lib/duePolicy";

const TODAY = "2026-10-25";
const noParts = { contracts: [], warranties: [] };
const ctx: DueContext = { today: TODAY, defaultReminderDays: "30,14,7,1" };

/** A stored calendar date `days` from the household's today. */
function inDays(days: number): Date {
  return new Date(`${addDays(TODAY, days)}T00:00:00.000Z`);
}

function contract(
  id: string,
  endInDays: number | null,
  extra: Partial<{ documents: number; renewalType: string; noticePeriodDays: number | null; status: string; reminderDaysBefore: string | null }> = {},
) {
  return {
    id,
    title: `Contract ${id}`,
    provider: "Provider",
    endDate: endInDays == null ? null : inDays(endInDays),
    renewalType: extra.renewalType ?? "MANUAL_RENEWAL",
    noticePeriodDays: extra.noticePeriodDays ?? null,
    status: extra.status ?? "ACTIVE",
    reminderDaysBefore: extra.reminderDaysBefore ?? null,
    cost: null as number | null,
    billingFrequency: null,
    currency: "AUD",
    startDate: null as Date | null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastCostReviewAt: null as Date | null,
    snoozedUntil: null as Date | null,
    snoozedFor: null as string | null,
    _count: { documents: extra.documents ?? 0 },
  };
}

function warranty(id: string, endInDays: number) {
  return {
    id,
    description: `Warranty ${id}`,
    manufacturer: null,
    warrantyEndDate: inDays(endInDays),
    reminderDaysBefore: null,
    snoozedUntil: null as Date | null,
    snoozedFor: null as string | null,
    _count: { documents: 0 },
  };
}

function dueItem(id: string, daysLeft: number): AttentionItem {
  const entry: DueEntry = {
    field: "endDate",
    date: addDays(TODAY, daysLeft),
    daysLeft,
    state: daysLeft < 0 ? "overdue" : "due-soon",
    label: id,
    labelParts: { key: "needsNewEndDate" },
  };
  return { id, kind: "contract", group: "due", title: id, entry, href: `/contracts/${id}` };
}

describe("groupAttentionItems", () => {
  it("puts the soonest real deadline first, whatever housekeeping exists", () => {
    const { due, housekeeping } = groupAttentionItems([
      buildReminderNudgeItem(),
      ...buildInboxItem(3),
      dueItem("in-20", 20),
      dueItem("overdue-2", -2),
      dueItem("in-1", 1),
      dueItem("overdue-10", -10),
    ]);

    expect(due.map((i) => i.id)).toEqual(["overdue-10", "overdue-2", "in-1", "in-20"]);
    expect(housekeeping.map((i) => i.id)).toEqual(["system-reminders", "inbox"]);
  });

  it("keeps undated items out of Due", () => {
    const { due } = groupAttentionItems([
      ...buildMissingDetailsItems({ contracts: 2, warranties: 1 }, noParts),
      buildReminderNudgeItem(),
    ]);
    expect(due).toEqual([]);
  });
});

describe("attention item actions", () => {
  it("never makes uploading a document the main action", () => {
    const items = [
      ...buildContractAttentionItems([contract("a", 5), contract("b", -3, { documents: 2 })], ctx),
      ...buildWarrantyAttentionItems([warranty("w", 10)], ctx),
    ];
    for (const item of items) {
      expect(item.action?.label ?? "").not.toMatch(/upload/i);
    }
    expect(items.find((i) => i.id === "a-endDate")?.noDocument).toBe(true);
    expect(items.find((i) => i.id === "b-endDate")?.noDocument).toBe(false);
  });

  it("gives an expiring warranty no action button", () => {
    const [item] = buildWarrantyAttentionItems([warranty("w", 10)], ctx);
    expect(item.group).toBe("due");
    expect(item.action).toBeUndefined();
  });
});

describe("Due rows follow the Due policy (#384)", () => {
  it("only an Expired manual-renewal Contract is overdue and can be marked cancelled", () => {
    const items = buildContractAttentionItems(
      [
        contract("manual", -3),
        contract("fixed", -3, { renewalType: "FIXED_TERM" }),
        contract("cancelled", 5, { status: "CANCELLED" }),
      ],
      ctx,
    );
    expect(items.map((i) => i.id)).toEqual(["manual-endDate"]);
    expect(items[0].entry?.state).toBe("overdue");
    expect(items[0].cancelContractId).toBe("manual");
  });

  it("an auto-renewing Contract past its end date is Housekeeping, not Due", () => {
    const [item] = buildContractAttentionItems([contract("auto", -3, { renewalType: "AUTO_RENEW" })], ctx);
    expect(item.group).toBe("housekeeping");
    expect(item.entry?.state).toBe("needs-new-end-date");
    expect(item.action).toEqual({ label: "Set the new end date", href: "/contracts/auto/renew" });
    expect(item.cancelContractId).toBeUndefined();
  });

  it("an end date opens the Renew form, a notice deadline the detail page (#353)", () => {
    const [ending] = buildContractAttentionItems([contract("c", 5)], ctx);
    expect(ending.entry?.field).toBe("endDate");
    expect(ending.action).toEqual({ label: "Renew", href: "/contracts/c/renew" });
    const [notice] = buildContractAttentionItems([contract("n", 10, { noticePeriodDays: 7 })], ctx);
    expect(notice.entry?.field).toBe("noticeDeadline");
    expect(notice.action).toEqual({ label: "Renew or cancel", href: "/contracts/n" });
  });

  it("a fixed-term Contract ending soon is Due but offers nothing to renew", () => {
    const [item] = buildContractAttentionItems([contract("fixed", 5, { renewalType: "FIXED_TERM" })], ctx);
    expect(item.group).toBe("due");
    expect(item.entry).toMatchObject({ state: "due-soon" });
    expect(item.action).toBeUndefined();
    expect(item.cancelContractId).toBeUndefined();
  });

  it("an auto-renewing Contract's end date is never Due", () => {
    expect(buildContractAttentionItems([contract("auto", 5, { renewalType: "AUTO_RENEW" })], ctx)).toEqual([]);
  });

  it("uses each record's due-soon window, not a fixed 30 days", () => {
    const items = buildContractAttentionItems(
      [contract("wide", 50, { reminderDaysBefore: "60" }), contract("narrow", 10, { reminderDaysBefore: "7" })],
      ctx,
    );
    expect(items.map((i) => i.id)).toEqual(["wide-endDate"]);
  });

  it("a date of today is due soon, not overdue", () => {
    const [item] = buildContractAttentionItems([contract("today", 0)], ctx);
    expect(item.entry).toMatchObject({ state: "due-soon", label: "Expires today" });
  });

  it("a Lapsed Warranty leaves the queue", () => {
    expect(buildWarrantyAttentionItems([warranty("lapsed", -1)], ctx)).toEqual([]);
  });

  it("gives a Vehicle one row per Due entry, each with its own state", () => {
    const items = buildVehicleAttentionItems(
      [
        {
          id: "v",
          label: "Car",
          archivedAt: null,
          regoExpiry: inDays(-2),
          insuranceExpiry: inDays(90),
          nextServiceDue: inDays(5),
          reminderDaysBefore: null,
          snoozedUntil: null,
          snoozedFor: null,
          contracts: [],
        },
      ],
      ctx,
    );
    expect(items.map((i) => [i.entry?.field, i.entry?.state, i.action?.label])).toEqual([
      ["regoExpiry", "overdue", "Update registration"],
      ["nextServiceDue", "due-soon", "Update service date"],
    ]);
    // #936: each button opens Edit vehicle at the date it is about.
    expect(items.map((i) => i.action?.href)).toEqual([
      `/vehicles/${items[0].id.replace("-regoExpiry", "")}/edit?update=regoExpiry`,
      `/vehicles/${items[0].id.replace("-regoExpiry", "")}/edit?update=nextServiceDue`,
    ]);
  });

  it("a Tenancy's lease end is Due, then Housekeeping once it passes", () => {
    const tenancy = (agreementId: string, leaseEnd: Date) => ({
      propertyId: "p",
      propertyLabel: "Flat",
      agreementId,
      tenantName: "Sam",
      leaseEnd,
      contract: null,
    });
    const items = buildTenancyAttentionItems([tenancy("soon", inDays(10)), tenancy("ended", inDays(-1))], ctx);
    expect(items.map((i) => [i.id, i.group])).toEqual([
      ["lease-soon", "due"],
      ["lease-ended-ended", "housekeeping"],
    ]);
    expect(items[1].entry?.label).toBe("Lease ended: set the new lease end");
  });

  it("a Tenancy's own Reminder thresholds set its due-soon window (#388)", () => {
    const lease = { propertyId: "p", propertyLabel: "Flat", agreementId: "a", tenantName: null, leaseEnd: inDays(50), contract: null };
    expect(buildTenancyAttentionItems([lease], ctx)).toEqual([]);
    expect(buildTenancyAttentionItems([{ ...lease, reminderDaysBefore: "60,30" }], ctx).map((i) => i.group)).toEqual([
      "due",
    ]);
  });

  it("a Tenancy whose linked Contract Covers its lease end has one Due row: the Contract's (#457)", () => {
    const rows = (contractEndInDays: number) => {
      const linked = contract("lease", contractEndInDays);
      const lease = {
        propertyId: "p",
        propertyLabel: "Flat",
        agreementId: "a",
        tenantName: null,
        leaseEnd: inDays(10),
        contract: { ...linked, extractionPending: false, deletedAt: null },
      };
      return [...buildContractAttentionItems([linked], ctx), ...buildTenancyAttentionItems([lease], ctx)].map((i) => i.id);
    };
    // Ending on the lease end, the Contract Covers it: one row, the Contract's.
    expect(rows(10)).toEqual(["lease-endDate"]);
    // Ending on another day inside the window, it doesn't: two obligations, two rows.
    expect(rows(20)).toEqual(["lease-endDate", "lease-a"]);
  });
});

describe("Reminder failure rows", () => {
  it("a failed lease Reminder links to its Property (#388)", () => {
    const lease = { propertyId: "p1", propertyLabel: "Flat", agreementId: "t1", tenantName: null, leaseEnd: inDays(10), contract: null };
    const items = buildReminderFailureItems(
      [{ ownerType: "TENANCY", ownerId: "t1", error: "HTTP 500" }],
      [],
      [],
      [],
      [lease],
    );
    expect(items).toEqual([
      expect.objectContaining({
        id: "failed-tenancy-t1",
        title: "Flat",
        subtitle: "Lease reminder delivery failed: HTTP 500",
        href: "/home/p1",
        badge: "Reminder failed",
      }),
    ]);
  });
});

describe("housekeeping builders", () => {
  it("names the details that are missing (#793)", () => {
    const [contracts, warranties] = buildMissingDetailsItems(
      { contracts: 3, warranties: 1 },
      {
        contracts: ["No end date", "No billing frequency", "No end date", "No end date"],
        warranties: ["No warranty end date", "No serial number or barcode"],
      },
    );
    expect(contracts.subtitle).toBe("3 with no end date, 1 with no billing frequency.");
    expect(warranties.subtitle).toBe("No warranty end date and no serial number or barcode.");
  });

  it("names Items, and opens the Items list, once Items are switched on (#380)", () => {
    const [row] = buildMissingDetailsItems(
      { contracts: 0, warranties: 0, items: 2 },
      { contracts: [], warranties: [], items: ["No warranty end date", "No serial number or barcode", "No serial number or barcode"] },
    );
    expect(row).toMatchObject({
      id: "missing-details-items",
      title: "2 items are missing key details",
      subtitle: "1 with no warranty end date, 2 with no serial number or barcode.",
      href: "/items?missing=details",
    });
  });

  it("only adds Inbox and missing-info rows when there's something to tidy", () => {
    expect(buildInboxItem(0)).toEqual([]);
    expect(buildMissingDetailsItems({ contracts: 0, warranties: 0, vehicles: 0 }, noParts)).toEqual([]);
    expect(buildInboxItem(1)[0].title).toBe("1 document waiting in your Inbox");
    const [row] = buildMissingDetailsItems({ contracts: 3, warranties: 0 }, noParts);
    expect(row.title).toBe("3 contracts are missing key details");
    expect(row.href).toBe("/contracts?missing=details");
    expect(row.action?.href).toBe("/contracts?missing=details");
    expect(buildMissingDetailsItems({ contracts: 0, warranties: 0, vehicles: 1 }, noParts)[0].href).toBe(
      "/vehicles?missing=details",
    );
  });
});
