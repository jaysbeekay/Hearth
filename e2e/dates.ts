import { addDays, householdDay, serverTimeZone } from "../src/lib/duePolicy";

/**
 * The day `days` after the household's today, as YYYY-MM-DD. The household
 * uses the server's time zone until a test picks another, and the e2e server
 * runs in this process's zone. A UTC date can be a day off from it (#869).
 */
export function householdDayIn(days: number, now = new Date(), timeZone = serverTimeZone(process.env.TZ)): string {
  return addDays(householdDay(now, timeZone), days);
}
