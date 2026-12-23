import { NextRequest, NextResponse } from "next/server";
import ical from "ical-generator";
import { prisma } from "@/lib/prisma";
import { getDueContext } from "@/lib/appSettings";
import { getCalendarFeedEvents } from "@/lib/calendarEvents";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { env, isAppUrlConfigured } from "@/lib/env";
import { addDays } from "@/lib/duePolicy";
import { dayStart } from "@/lib/listDue";
import { hashToken } from "@/lib/crypto";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return new NextResponse("Missing token", { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { icalTokenHash: hashToken(token) },
  });
  if (!user) {
    return new NextResponse("Invalid token", { status: 401 });
  }

  // The token identifies which household member subscribed, for revocation —
  // it does not narrow what the feed contains. Hearth is household-wide, and a
  // calendar filtered to rows this user happened to create was silently
  // missing most of the household's renewals.

  const enabledModules = await getEnabledModuleKeys();
  // #760: without APP_URL the fallback is localhost, which a calendar app on
  // another device can't open, so events leave the link out, as reminders do.
  const appUrl = isAppUrlConfigured() ? env.appUrl : null;
  const link = (path: string) => (appUrl ? `${appUrl}${path}` : null);

  const calendar = ical({ name: "Hearth", timezone: "UTC" });

  // The same events as Upcoming, plus past ones (#674).
  for (const event of await getCalendarFeedEvents(enabledModules, await getDueContext())) {
    const start = dayStart(event.date);
    const nextDay = dayStart(addDays(event.date, 1));
    const isTrip = event.kind === "trip";
    calendar.createEvent({
      id: event.id,
      start,
      end: isTrip && event.endDate ? dayStart(event.endDate) : nextDay,
      allDay: !isTrip,
      summary: event.feed.summary,
      description: event.feed.description,
      url: link(event.href),
    });
  }

  return new NextResponse(calendar.toString(), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="hearth.ics"',
      // The URL carries a bearer token in its query string — the one shape
      // calendar clients universally support. Keep it out of shared caches
      // and out of any Referer header a fetched URL might generate.
      "Cache-Control": "no-store, private",
      "Referrer-Policy": "no-referrer",
    },
  });
}
