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

  it("still lets an existing feed be revoked, and says it keeps working", () => {
    const html = render(true);
    expect(html).toContain("Revoke feed");
    expect(html).toContain("keeps working");
  });
});

// #768 review: the Compose file and .env.example default APP_URL to
// http://localhost:3000. A calendar on the server itself can use that, so the
// feed is still offered, with a warning that other devices can't.
describe("IcalTokenSection with a loopback APP_URL (#768 review)", () => {
  const render = (appUrl: string) =>
    renderToStaticMarkup(createElement(IcalTokenSection, { hasToken: false, appUrl }));

  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://app.localhost"])(
    "offers the feed and warns other devices can't open %s",
    (url) => {
      const html = render(url);
      expect(html).toContain("Create calendar feed");
      expect(html).toContain("only a calendar app on the computer");
    },
  );

  it.each(["https://hearth.example.com", "http://192.168.1.20:3000", "http://hearth.local:3000"])(
    "doesn't warn for %s",
    (url) => {
      expect(render(url)).not.toContain("only a calendar app on the computer");
    },
  );
});
