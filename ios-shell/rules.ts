// The rules the phone app shares with the server (ADR 0010).
// `npm run build:shell-rules` bundles them into www/rules.js as the global
// `HearthRules`. To share another rule, export it here, run the command and
// delete the copy in www/app.js.

// The Due policy and Cost review
export {
  addDays,
  calendarDayOf,
  daysBetween,
  dueEntries,
  formatDueDate,
  householdDay,
  isDue,
  MAX_COST_REVIEW_MONTHS,
  shortMonthName,
} from "@/lib/duePolicy";

// The Reminder plan
export {
  reminderEntries,
  reminderPlan,
  reminderThresholds,
  upcomingReminderDays,
} from "@/lib/notifications/reminderSchedule";

// Snooze
export { activeSnoozeUntil, MAX_SNOOZE_DAYS, SNOOZE_PRESETS, snoozeKey } from "@/lib/snooze";
