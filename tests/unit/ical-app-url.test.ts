// #760 — without APP_URL, the iCal feed and its subscribe URL fell back to
// http://localhost:3000, which no other device can reach. The feed now leaves
// record links out, as reminder emails do, and the subscribe UI says to set
// APP_URL instead of handing out a localhost URL.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { hashToken } from "@/lib/crypto";

vi.mock("@/lib/actions/ical", () => ({ generateIcalToken: vi.fn(), revokeIcalToken: vi.fn() }));

const db = setupTestDb();
const { GET } = await import("@/app/api/ical/route");
const { IcalTokenSection } = await import("@/components/IcalTokenSection");

afterEach(() => vi.unstubAllEnvs());

async function feed() {
  const user = await createTestUser();
  await db.prisma.user.update({ where: { id: user.id }, data: { icalTokenHash: hashToken("feed-token") } });
  await db.prisma.contract.create({
    data: {
      title: "Broadband",
      category: "OTHER",
      provider: "ISP",
      renewalType: "FIXED_TERM",
      endDate: new Date("2027-03-01T00:00:00Z"),
      createdById: user.id,
    },
  });
  const res = await GET(new NextRequest("http://localhost/api/ical?token=feed-token"));
  return res.text();
}

describe("iCal feed links (#760)", () => {
  it("leaves record links out when APP_URL isn't set", async () => {
    vi.stubEnv("APP_URL", "");
    const ics = await feed();
    expect(ics).toContain("SUMMARY:Broadband (ends)");
    expect(ics).not.toMatch(/^URL/m);
    expect(ics).not.toContain("localhost:3000");
  });

  it("links each event to its record when APP_URL is set", async () => {
    vi.stubEnv("APP_URL", "https://hearth.example.com");
    const ics = await feed();
    expect(ics).toMatch(/^URL[^:]*:.*\/contracts\//m);
  });
});

describe("IcalTokenSection without APP_URL (#760)", () => {
  const render = (hasToken: boolean) =>
    renderToStaticMarkup(createElement(IcalTokenSection, { hasToken, appUrl: null }));

  it("says to set APP_URL instead of offering a feed URL", () => {
    const html = render(false);
    expect(html).toContain("Set APP_URL");
    expect(html).not.toContain("Create calendar feed");
  });

  it("still lets an existing feed be revoked", () => {
    expect(render(true)).toContain("Revoke feed");
  });
});
