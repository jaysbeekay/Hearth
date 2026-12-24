// #948 — how the phone app's standalone screens write dates, money and status.
// The phone app has no build step, so its formatters are read from its source.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BILLING_LABELS, OCCUPANCY_STATUS_LABELS, formatCurrency, formatDate } from "@/lib/utils";

const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");
const months = /const DUE_MONTHS = \[.*\];/.exec(source)?.[0];
const block = /const CURRENCIES = \{[\s\S]*?\nfunction readableTimestamp\([\s\S]*?\n\}/.exec(source)?.[0];
if (!months || !block) throw new Error("display formatters not found in ios-shell/www/app.js");
const phone = new Function(
  `${months}\n${block}; return { money, costPerPeriod, valueLabel, readableDate, readableTimestamp, BILLING_LABELS, CONTRACT_STATUS_LABELS, OCCUPANCY_LABELS };`,
)();

describe("phone app money (#948)", () => {
  it("writes the amount with its symbol and decimals, as the web does", () => {
    expect(phone.money(89, "AUD", "en-AU")).toBe("$89.00");
    expect(phone.money(510.1, "AUD", "en-AU")).toBe("$510.10");
    expect(phone.money(1234.5, "ZAR", "en-ZA")).toBe(formatCurrency(1234.5, "ZAR", undefined, "en-ZA"));
    expect(phone.money(500, "JPY", "en-AU")).toBe(formatCurrency(500, "JPY", undefined, "en-AU"));
  });

  it("shows nothing for a missing amount and zero for zero", () => {
    expect(phone.money(null, "AUD", "en-AU")).toBeNull();
    expect(phone.money("", "AUD", "en-AU")).toBeNull();
    expect(phone.money(0, "AUD", "en-AU")).toBe("$0.00");
  });

  it("falls back to the code for a currency Intl doesn't know", () => {
    expect(phone.money(5, "ZZ", "en-AU")).toBe("ZZ 5.00");
  });

  it("follows the amount with how often it's paid", () => {
    expect(phone.costPerPeriod("$89.00", "MONTHLY")).toBe("$89.00 a month");
    expect(phone.costPerPeriod("$1,200.00", "ANNUALLY")).toBe("$1,200.00 a year");
    expect(phone.costPerPeriod("$40.00", "FORTNIGHTLY")).toBe("$40.00 a fortnight");
    expect(phone.costPerPeriod("$99.00", "ONE_OFF")).toBe("$99.00 one-off");
    expect(phone.costPerPeriod("$89.00", null)).toBe("$89.00");
    expect(phone.costPerPeriod(null, "MONTHLY")).toBeNull();
  });
});

describe("phone app status labels (#948)", () => {
  it("writes stored values in sentence case", () => {
    expect(phone.valueLabel(phone.CONTRACT_STATUS_LABELS, "ACTIVE")).toBe("Active");
    expect(phone.valueLabel(phone.CONTRACT_STATUS_LABELS, "CANCELLED")).toBe("Cancelled");
    expect(phone.valueLabel(phone.BILLING_LABELS, "ONE_OFF")).toBe("One-off");
    expect(phone.valueLabel(phone.OCCUPANCY_LABELS, "OWNER_OCCUPIED")).toBe("Owner-occupied");
  });

  it("uses the web's labels for every value the web has", () => {
    expect(phone.OCCUPANCY_LABELS).toEqual(OCCUPANCY_STATUS_LABELS);
    // The phone's form also offers FORTNIGHTLY, which the web doesn't have.
    for (const [value, label] of Object.entries(BILLING_LABELS)) expect(phone.BILLING_LABELS[value], value).toBe(label);
  });

  it("shows an unknown value as stored, and nothing for none", () => {
    expect(phone.valueLabel(phone.CONTRACT_STATUS_LABELS, "PAUSED")).toBe("PAUSED");
    expect(phone.valueLabel(phone.CONTRACT_STATUS_LABELS, "constructor")).toBe("constructor");
    expect(phone.valueLabel(phone.CONTRACT_STATUS_LABELS, null)).toBeNull();
  });
});

describe("phone app dates (#948)", () => {
  it("writes a calendar date as the web does", () => {
    expect(phone.readableDate("2099-06-30", "en-AU")).toBe("30 Jun 2099");
    expect(phone.readableDate("2099-06-30", "en-AU")).toBe(formatDate("2099-06-30"));
    expect(phone.readableDate("2027-03-01T00:00:00.000Z", "en-AU")).toBe("1 Mar 2027");
  });

  it("puts the month first where the phone's region does", () => {
    expect(phone.readableDate("2099-06-30", "en-US")).toBe("Jun 30, 2099");
    expect(phone.readableDate("2099-06-30", "en-US")).toBe(formatDate("2099-06-30", "MM/DD/YYYY"));
    expect(phone.readableDate("2099-06-30", "en-GB")).toBe("30 Jun 2099");
  });

  it("puts the day first where the phone's region puts the year first", () => {
    for (const locale of ["ja-JP", "sv-SE", "zh-CN", "en-CA"]) expect(phone.readableDate("2099-06-30", locale), locale).toBe("30 Jun 2099");
  });

  it("keeps a calendar date's day across a year boundary, whatever the phone's time zone", () => {
    // A stored day never moves, even on a phone west of UTC on New Year's Eve.
    const zone = process.env.TZ;
    try {
      for (const tz of ["America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
        process.env.TZ = tz;
        expect(phone.readableDate("2026-12-31", "en-AU"), tz).toBe("31 Dec 2026");
        expect(phone.readableDate("2027-01-01T00:00:00.000Z", "en-AU"), tz).toBe("1 Jan 2027");
      }
    } finally {
      process.env.TZ = zone;
    }
  });

  it("writes a moment as the day it fell on in the phone's time zone, across a day and a year boundary", () => {
    const moment = "2026-12-31T22:30:00.000Z";
    expect(phone.readableTimestamp(moment, "en-AU", "UTC")).toBe("31 Dec 2026");
    expect(phone.readableTimestamp(moment, "en-AU", "Africa/Johannesburg")).toBe("1 Jan 2027");
    expect(phone.readableTimestamp(moment, "en-AU", "America/Los_Angeles")).toBe("31 Dec 2026");
    expect(phone.readableTimestamp("2026-06-15T23:30:00.000Z", "en-AU", "Australia/Sydney")).toBe("16 Jun 2026");
  });

  it("shows nothing for no date, and an unreadable one as stored", () => {
    expect(phone.readableDate(null, "en-AU")).toBeNull();
    expect(phone.readableDate("soon", "en-AU")).toBe("soon");
    expect(phone.readableTimestamp("", "en-AU")).toBeNull();
    expect(phone.readableTimestamp("soon", "en-AU")).toBe("soon");
  });
});
