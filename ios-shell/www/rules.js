// Generated from src/lib by `npm run build:shell-rules`. Do not edit.
// The rules it holds are listed in ios-shell/rules.ts (ADR 0010).
var HearthRules = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // ios-shell/rules.ts
  var rules_exports = {};
  __export(rules_exports, {
    MAX_COST_REVIEW_MONTHS: () => MAX_COST_REVIEW_MONTHS,
    MAX_SNOOZE_DAYS: () => MAX_SNOOZE_DAYS,
    SNOOZE_PRESETS: () => SNOOZE_PRESETS,
    activeSnoozeUntil: () => activeSnoozeUntil,
    addDays: () => addDays,
    calendarDayOf: () => calendarDayOf,
    daysBetween: () => daysBetween,
    dueEntries: () => dueEntries,
    formatDueDate: () => formatDueDate,
    householdDay: () => householdDay,
    isDue: () => isDue,
    reminderEntries: () => reminderEntries,
    reminderPlan: () => reminderPlan,
    reminderThresholds: () => reminderThresholds,
    shortMonthName: () => shortMonthName,
    snoozeKey: () => snoozeKey,
    upcomingReminderDays: () => upcomingReminderDays
  });

  // src/lib/dateParts.ts
  var MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December"
  ];
  function longMonthName(month) {
    return Number.isInteger(month) && month >= 1 && month <= 12 ? MONTHS.at(month - 1) ?? "" : "";
  }
  function shortMonthName(month) {
    return longMonthName(month).slice(0, 3);
  }
  function isValidTimeZone(timeZone) {
    if (!timeZone) return false;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      return true;
    } catch {
      return false;
    }
  }
  function resolveTimeZone(...candidates) {
    return candidates.find(isValidTimeZone) ?? "UTC";
  }
  function zonedDayParts(date, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: resolveTimeZone(timeZone),
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const part = (type) => Number(parts.find((p) => p.type === type)?.value);
    return { year: part("year"), month: part("month"), day: part("day") };
  }
  function isoDay({ year, month, day }) {
    const pad = (n, width = 2) => String(n).padStart(width, "0");
    return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
  }

  // src/lib/notifications/thresholds.ts
  function parseThresholds(value, defaultDays = "30,14,7,1") {
    const source = value && value.trim() ? value : defaultDays;
    const days = source.split(",").map((part) => Number(part.trim())).filter((n) => Number.isFinite(n) && n >= 0);
    return Array.from(new Set(days)).sort((a, b) => a - b);
  }

  // src/lib/duePolicy.ts
  var DAY_MS = 864e5;
  function householdDay(now, timeZone) {
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error(`householdDay needs a valid Date for "now", got ${String(now)}`);
    }
    return isoDay(zonedDayParts(now, timeZone));
  }
  var DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  var TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
  function utcMidnight(y, m, d) {
    const date = /* @__PURE__ */ new Date(0);
    date.setUTCFullYear(y, m - 1, d);
    return date.getTime();
  }
  function dayOf(ms) {
    const date = new Date(ms);
    const year = date.getUTCFullYear();
    if (Number.isNaN(year) || year < 0 || year > 9999) return null;
    const pad = (n, width = 2) => String(n).padStart(width, "0");
    return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }
  function toDay(value) {
    if (value == null || value === "") return null;
    if (value instanceof Date) return dayOf(value.getTime());
    if (DAY_PATTERN.test(value)) {
      const [y, m, d] = value.split("-").map(Number);
      return dayOf(utcMidnight(y, m, d)) === value ? value : null;
    }
    if (TIMESTAMP_PATTERN.test(value)) return dayOf(new Date(value).getTime());
    return null;
  }
  function calendarDayOf(value) {
    return toDay(value);
  }
  function dayNumber(day) {
    const [y, m, d] = day.split("-").map(Number);
    return utcMidnight(y, m, d) / DAY_MS;
  }
  function addDays(day, days) {
    return dayOf((dayNumber(day) + days) * DAY_MS) ?? day;
  }
  function addMonths(day, months) {
    const [y, m, d] = day.split("-").map(Number);
    const index = y * 12 + (m - 1) + months;
    const year = Math.floor(index / 12);
    const month = index % 12 + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const pad = (n) => String(n).padStart(2, "0");
    return `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
  }
  function daysBetween(from, to) {
    return dayNumber(to) - dayNumber(from);
  }
  function formatDueDate(day, today) {
    const [, m, d] = day.split("-").map(Number);
    const short = `${d} ${shortMonthName(m)}`;
    return day.slice(0, 4) === today.slice(0, 4) ? short : `${short} ${day.slice(0, 4)}`;
  }
  var PLAIN_DUE_LABEL_FORMAT = { date: formatDueDate };
  function upcomingVerb(key) {
    switch (key) {
      case "cancelBy":
        return "Cancel by";
      case "renews":
        return "Renews";
      case "expires":
        return "Expires";
      case "ends":
        return "Ends";
      case "regoDue":
        return "Registration due";
      case "insuranceDue":
        return "Insurance due";
      case "serviceDue":
        return "Service due";
      case "leaseEnds":
        return "Lease ends";
      case "costReview":
        return "Cost review";
      case "ended":
        return "Ended";
      case "lapsed":
        return "Lapsed";
    }
  }
  function renderDueLabel(label, format = PLAIN_DUE_LABEL_FORMAT) {
    const ago = (days) => days === 1 ? "yesterday" : `${days} days ago`;
    switch (label.key) {
      case "expiredAgo":
        return `Expired ${ago(label.days)}`;
      case "regoExpiredAgo":
        return `Registration expired ${ago(label.days)}`;
      case "insuranceExpiredAgo":
        return `Insurance expired ${ago(label.days)}`;
      case "serviceOverdue":
        return `Service overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
      case "costReviewOverdue":
        return `Cost review overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
      case "needsNewEndDate":
        return "Needs new end date";
      case "leaseEnded":
        return "Lease ended: set the new lease end";
      default: {
        const on = label.date === label.today ? "today" : format.date(label.date, label.today);
        return `${upcomingVerb(label.key)} ${on}`;
      }
    }
  }
  function makeEntry(field, date, daysLeft, state, labelParts) {
    return { field, date, daysLeft, state, label: renderDueLabel(labelParts), labelParts };
  }
  function noticeApplies(input) {
    return input.renewalType !== "FIXED_TERM" && input.noticePeriodDays != null && Number.isInteger(input.noticePeriodDays) && input.noticePeriodDays > 0;
  }
  function noticeDeadline(input) {
    const end = toDay(input.endDate);
    return end && noticeApplies(input) ? addDays(end, -input.noticePeriodDays) : null;
  }
  function wholeDayThresholds(value) {
    if (!value?.trim()) return [];
    return parseThresholds(value).filter(Number.isInteger);
  }
  function dueSoonWindow(reminderDaysBefore, defaultReminderDays) {
    const own = wholeDayThresholds(reminderDaysBefore);
    const days = own.length > 0 ? own : wholeDayThresholds(defaultReminderDays);
    return days.length > 0 ? Math.max(...days) : 0;
  }
  function isDue(entry) {
    return entry.state === "due-soon" || entry.state === "overdue";
  }
  function upcoming(field, date, daysLeft, window, key, today) {
    return makeEntry(field, date, daysLeft, daysLeft <= window ? "due-soon" : "later", { key, date, today });
  }
  var MAX_COST_REVIEW_MONTHS = 120;
  function costReviewApplies(record) {
    if (record.status === "CANCELLED" || record.renewalType !== "AUTO_RENEW") return false;
    if (typeof record.cost !== "number" || !(record.cost > 0)) return false;
    return noticeDeadline(record) === null;
  }
  function addedDay(createdAt, timeZone) {
    if (createdAt instanceof Date) return dayOf(createdAt.getTime()) && householdDay(createdAt, timeZone ?? "UTC");
    return typeof createdAt === "string" && TIMESTAMP_PATTERN.test(createdAt) ? addedDay(new Date(createdAt), timeZone) : toDay(createdAt);
  }
  function costReviewDay(record, ctx) {
    const setting = ctx.costReview;
    if (!setting || !Number.isInteger(setting.intervalMonths)) return null;
    if (setting.intervalMonths < 1 || setting.intervalMonths > MAX_COST_REVIEW_MONTHS) return null;
    if (!costReviewApplies(record)) return null;
    const reviewed = toDay(record.lastCostReviewAt);
    if (reviewed) return addMonths(reviewed, setting.intervalMonths);
    const started = toDay(record.startDate) ?? addedDay(record.createdAt, setting.timeZone);
    const from = [started, toDay(setting.since)].filter((day) => day != null).sort().at(-1);
    return from ? addMonths(from, setting.intervalMonths) : null;
  }
  function contractEntries(record, ctx) {
    const entries = contractDateEntries(record, ctx);
    const review = costReviewDay(record, ctx);
    if (!review) return entries;
    const daysLeft = daysBetween(ctx.today, review);
    if (daysLeft < 0) return [...entries, makeEntry("costReview", review, daysLeft, "overdue", { key: "costReviewOverdue", days: -daysLeft })];
    const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
    return [...entries, upcoming("costReview", review, daysLeft, window, "costReview", ctx.today)];
  }
  function contractDateEntries(record, ctx) {
    if (record.status === "CANCELLED") return [];
    const end = toDay(record.endDate);
    if (!end) return [];
    const { today } = ctx;
    const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
    const deadline = noticeDeadline(record);
    if (deadline) {
      const days = daysBetween(today, deadline);
      if (days >= 0) return [upcoming("noticeDeadline", deadline, days, window, "cancelBy", today)];
    }
    const daysLeft = daysBetween(today, end);
    if (daysLeft >= 0) {
      if (record.renewalType === "AUTO_RENEW") {
        return [makeEntry("endDate", end, daysLeft, "later", { key: "renews", date: end, today })];
      }
      return [upcoming("endDate", end, daysLeft, window, record.renewalType === "FIXED_TERM" ? "ends" : "expires", today)];
    }
    switch (record.renewalType) {
      case "FIXED_TERM":
        return [makeEntry("endDate", end, daysLeft, "ended", { key: "ended", date: end, today })];
      case "AUTO_RENEW":
        return [makeEntry("endDate", end, daysLeft, "needs-new-end-date", { key: "needsNewEndDate" })];
      default:
        return [makeEntry("endDate", end, daysLeft, "overdue", { key: "expiredAgo", days: -daysLeft })];
    }
  }
  function warrantyEntries(record, ctx) {
    const end = toDay(record.warrantyEndDate);
    if (!end) return [];
    const { today } = ctx;
    const daysLeft = daysBetween(today, end);
    if (daysLeft < 0) {
      return [makeEntry("warrantyEndDate", end, daysLeft, "lapsed", { key: "lapsed", date: end, today })];
    }
    const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
    return [upcoming("warrantyEndDate", end, daysLeft, window, "ends", today)];
  }
  var VEHICLE_FIELDS = [
    { field: "regoExpiry", due: "regoDue", passed: "regoExpiredAgo" },
    { field: "insuranceExpiry", due: "insuranceDue", passed: "insuranceExpiredAgo" },
    { field: "nextServiceDue", due: "serviceDue", passed: "serviceOverdue" }
  ];
  function vehicleEntries(record, ctx) {
    if (record.archivedAt != null) return [];
    const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
    const entries = [];
    for (const { field, due, passed } of VEHICLE_FIELDS) {
      if (record.coveredFields?.includes(field)) {
        const ended = toDay(record.fixedTermCoverEnds?.[field]);
        const daysLeft2 = ended ? daysBetween(ctx.today, ended) : 0;
        if (ended && daysLeft2 < 0) entries.push(makeEntry(field, ended, daysLeft2, "overdue", { key: passed, days: -daysLeft2 }));
        continue;
      }
      const date = toDay(record[field]);
      if (!date) continue;
      const daysLeft = daysBetween(ctx.today, date);
      entries.push(
        daysLeft < 0 ? makeEntry(field, date, daysLeft, "overdue", { key: passed, days: -daysLeft }) : upcoming(field, date, daysLeft, window, due, ctx.today)
      );
    }
    return entries;
  }
  function tenancyEntries(record, ctx) {
    if (record.coveredFields?.includes("leaseEnd")) {
      const ended = toDay(record.fixedTermCoverEnds?.leaseEnd);
      const daysLeft2 = ended ? daysBetween(ctx.today, ended) : 0;
      return ended && daysLeft2 < 0 ? [makeEntry("leaseEnd", ended, daysLeft2, "needs-new-end-date", { key: "leaseEnded" })] : [];
    }
    const end = toDay(record.leaseEnd);
    if (!end) return [];
    const daysLeft = daysBetween(ctx.today, end);
    if (daysLeft < 0) {
      return [makeEntry("leaseEnd", end, daysLeft, "needs-new-end-date", { key: "leaseEnded" })];
    }
    const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
    return [upcoming("leaseEnd", end, daysLeft, window, "leaseEnds", ctx.today)];
  }
  function dueEntries(record, ctx) {
    const entries = (() => {
      switch (record.kind) {
        case "contract":
          return contractEntries(record, ctx);
        case "warranty":
          return warrantyEntries(record, ctx);
        case "vehicle":
          return vehicleEntries(record, ctx);
        case "tenancy":
          return tenancyEntries(record, ctx);
      }
    })();
    return entries.sort((a, b) => a.daysLeft - b.daysLeft);
  }

  // src/lib/snooze.ts
  var MAX_SNOOZE_DAYS = 366;
  var SNOOZE_PRESETS = [
    { days: 7, label: "1 week" },
    { days: 30, label: "30 days" }
  ];
  function snoozeKey(record) {
    const day = (value) => calendarDayOf(value) ?? "";
    switch (record.kind) {
      case "contract": {
        const reviewed = day(record.lastCostReviewAt);
        return `contract:${day(record.endDate)}:${record.noticePeriodDays ?? ""}${reviewed && `:${reviewed}`}`;
      }
      case "warranty":
        return `warranty:${day(record.warrantyEndDate)}`;
      case "vehicle":
        return `vehicle:${day(record.regoExpiry)}:${day(record.insuranceExpiry)}:${day(record.nextServiceDue)}`;
    }
  }
  function activeSnoozeUntil(record, today) {
    if (record.kind === "tenancy") return null;
    const until = calendarDayOf(record.snoozedUntil);
    if (!until || !record.snoozedFor) return null;
    if (until <= today) return null;
    if (record.snoozedFor !== snoozeKey(record)) return null;
    return until;
  }

  // src/lib/notifications/reminderSchedule.ts
  var REMINDER_CHANNELS = ["EMAIL", "NTFY", "WEBHOOK", "PUSH"];
  var NOTHING = { sendNow: null, nextReminderOn: null };
  function nothing() {
    return { EMAIL: NOTHING, NTFY: NOTHING, WEBHOOK: NOTHING, PUSH: NOTHING };
  }
  function reminderThresholds(reminderDaysBefore, defaultDays) {
    const whole = (value) => value?.trim() ? parseThresholds(value).filter(Number.isInteger) : [];
    const own = whole(reminderDaysBefore);
    return own.length > 0 ? own : whole(defaultDays);
  }
  function remindableState(entry) {
    return entry.daysLeft >= 0 && (entry.state === "due-soon" || entry.state === "later");
  }
  function reminderEntries(record, ctx) {
    return dueEntries(record, ctx).filter(
      (entry) => remindableState(entry) && !(record.kind === "contract" && record.renewalType === "AUTO_RENEW" && entry.field === "endDate")
    );
  }
  function reminderSchedule(entry, thresholds, sentLog, today) {
    const schedule = nothing();
    if (!remindableState(entry) || thresholds.length === 0) return schedule;
    const crossed = thresholds.filter((t) => entry.daysLeft <= t);
    const current = crossed.length > 0 ? Math.min(...crossed) : null;
    for (const channel of REMINDER_CHANNELS) {
      const sent = new Set(
        sentLog.filter(
          (row) => row.status === "SENT" && row.channel === channel && row.field === entry.field && row.dueDate === entry.date
        ).map((row) => row.thresholdDays)
      );
      if (current != null && !sent.has(current)) {
        schedule[channel] = { sendNow: current, nextReminderOn: today };
        continue;
      }
      const ahead = thresholds.filter((t) => t < entry.daysLeft && !sent.has(t));
      const next = ahead.length > 0 ? addDays(entry.date, -Math.max(...ahead)) : null;
      schedule[channel] = { sendNow: null, nextReminderOn: next != null && next > today ? next : null };
    }
    return schedule;
  }
  function reminderPlan(record, ctx, sentLog) {
    const thresholds = reminderThresholds(record.reminderDaysBefore, ctx.defaultReminderDays);
    const held = record.extractionPending === true;
    const snoozedUntil = activeSnoozeUntil(record, ctx.today);
    if (held || snoozedUntil) return { held, snoozedUntil, thresholds, entries: [] };
    return {
      held,
      snoozedUntil,
      thresholds,
      entries: reminderEntries(record, ctx).map((entry) => ({
        entry,
        schedule: reminderSchedule(entry, thresholds, sentLog, ctx.today)
      }))
    };
  }
  function upcomingReminderDays(plan, today, horizonDays) {
    const until = addDays(today, horizonDays);
    return plan.entries.flatMap(
      ({ entry }) => plan.thresholds.map((thresholdDays) => ({ entry, thresholdDays, day: addDays(entry.date, -thresholdDays) })).filter(({ day }) => day >= today && day <= until)
    );
  }
  return __toCommonJS(rules_exports);
})();
globalThis.HearthRules = HearthRules;
