// Generated from src/lib by `npm run build:shell-rules`. Do not edit.
// The rules it holds are listed in ios-shell/rules.ts (ADR 0010).
globalThis.HearthRules = (() => {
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
  const parts2 = new Intl.DateTimeFormat("en-US", {
    timeZone: resolveTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const part = (type) => Number(parts2.find((p) => p.type === type)?.value);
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
var TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(|:\d{2}|:\d{2}\.\d+)(Z|[+-]\d{2}:\d{2})$/;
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
function vehicleDates({ regoExpiry, insuranceExpiry, nextServiceDue, fixedTermCoverEnds: ends }) {
  return [
    { field: "regoExpiry", value: regoExpiry, coverEnd: ends?.regoExpiry, due: "regoDue", passed: "regoExpiredAgo" },
    { field: "insuranceExpiry", value: insuranceExpiry, coverEnd: ends?.insuranceExpiry, due: "insuranceDue", passed: "insuranceExpiredAgo" },
    { field: "nextServiceDue", value: nextServiceDue, coverEnd: ends?.nextServiceDue, due: "serviceDue", passed: "serviceOverdue" }
  ];
}
function vehicleEntries(record, ctx) {
  if (record.archivedAt != null) return [];
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  const entries = [];
  for (const { field, value, coverEnd, due, passed } of vehicleDates(record)) {
    if (record.coveredFields?.includes(field)) {
      const ended = toDay(coverEnd);
      const daysLeft2 = ended ? daysBetween(ctx.today, ended) : 0;
      if (ended && daysLeft2 < 0) entries.push(makeEntry(field, ended, daysLeft2, "overdue", { key: passed, days: -daysLeft2 }));
      continue;
    }
    const date = toDay(value);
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

// src/lib/currencies.ts
var CURRENCY_NAMES = {
  AED: "United Arab Emirates Dirham",
  AFN: "Afghan Afghani",
  ALL: "Albanian Lek",
  AMD: "Armenian Dram",
  AOA: "Angolan Kwanza",
  ARS: "Argentine Peso",
  AUD: "Australian Dollar",
  AWG: "Aruban Florin",
  AZN: "Azerbaijani Manat",
  BAM: "Bosnia-Herzegovina Convertible Mark",
  BBD: "Barbadian Dollar",
  BDT: "Bangladeshi Taka",
  BHD: "Bahraini Dinar",
  BIF: "Burundian Franc",
  BMD: "Bermudan Dollar",
  BND: "Brunei Dollar",
  BOB: "Bolivian Boliviano",
  BRL: "Brazilian Real",
  BSD: "Bahamian Dollar",
  BTN: "Bhutanese Ngultrum",
  BWP: "Botswanan Pula",
  BYN: "Belarusian Ruble",
  BZD: "Belize Dollar",
  CAD: "Canadian Dollar",
  CDF: "Congolese Franc",
  CHF: "Swiss Franc",
  CLP: "Chilean Peso",
  CNY: "Chinese Yuan",
  COP: "Colombian Peso",
  CRC: "Costa Rican Colón",
  CUP: "Cuban Peso",
  CVE: "Cape Verdean Escudo",
  CZK: "Czech Koruna",
  DJF: "Djiboutian Franc",
  DKK: "Danish Krone",
  DOP: "Dominican Peso",
  DZD: "Algerian Dinar",
  EGP: "Egyptian Pound",
  ERN: "Eritrean Nakfa",
  ETB: "Ethiopian Birr",
  EUR: "Euro",
  FJD: "Fijian Dollar",
  FKP: "Falkland Islands Pound",
  GBP: "British Pound",
  GEL: "Georgian Lari",
  GHS: "Ghanaian Cedi",
  GIP: "Gibraltar Pound",
  GMD: "Gambian Dalasi",
  GNF: "Guinean Franc",
  GTQ: "Guatemalan Quetzal",
  GYD: "Guyanaese Dollar",
  HKD: "Hong Kong Dollar",
  HNL: "Honduran Lempira",
  HTG: "Haitian Gourde",
  HUF: "Hungarian Forint",
  IDR: "Indonesian Rupiah",
  ILS: "Israeli New Shekel",
  INR: "Indian Rupee",
  IQD: "Iraqi Dinar",
  IRR: "Iranian Rial",
  ISK: "Icelandic Króna",
  JMD: "Jamaican Dollar",
  JOD: "Jordanian Dinar",
  JPY: "Japanese Yen",
  KES: "Kenyan Shilling",
  KGS: "Kyrgyz Som",
  KHR: "Cambodian Riel",
  KMF: "Comorian Franc",
  KPW: "North Korean Won",
  KRW: "South Korean Won",
  KWD: "Kuwaiti Dinar",
  KYD: "Cayman Islands Dollar",
  KZT: "Kazakhstani Tenge",
  LAK: "Laotian Kip",
  LBP: "Lebanese Pound",
  LKR: "Sri Lankan Rupee",
  LRD: "Liberian Dollar",
  LSL: "Lesotho Loti",
  LYD: "Libyan Dinar",
  MAD: "Moroccan Dirham",
  MDL: "Moldovan Leu",
  MGA: "Malagasy Ariary",
  MKD: "Macedonian Denar",
  MMK: "Myanmar Kyat",
  MNT: "Mongolian Tugrik",
  MOP: "Macanese Pataca",
  MRU: "Mauritanian Ouguiya",
  MUR: "Mauritian Rupee",
  MVR: "Maldivian Rufiyaa",
  MWK: "Malawian Kwacha",
  MXN: "Mexican Peso",
  MYR: "Malaysian Ringgit",
  MZN: "Mozambican Metical",
  NAD: "Namibian Dollar",
  NGN: "Nigerian Naira",
  NIO: "Nicaraguan Córdoba",
  NOK: "Norwegian Krone",
  NPR: "Nepalese Rupee",
  NZD: "New Zealand Dollar",
  OMR: "Omani Rial",
  PAB: "Panamanian Balboa",
  PEN: "Peruvian Sol",
  PGK: "Papua New Guinean Kina",
  PHP: "Philippine Peso",
  PKR: "Pakistani Rupee",
  PLN: "Polish Zloty",
  PYG: "Paraguayan Guarani",
  QAR: "Qatari Riyal",
  RON: "Romanian Leu",
  RSD: "Serbian Dinar",
  RUB: "Russian Ruble",
  RWF: "Rwandan Franc",
  SAR: "Saudi Riyal",
  SBD: "Solomon Islands Dollar",
  SCR: "Seychellois Rupee",
  SDG: "Sudanese Pound",
  SEK: "Swedish Krona",
  SGD: "Singapore Dollar",
  SHP: "St. Helena Pound",
  SLE: "Sierra Leonean Leone",
  SOS: "Somali Shilling",
  SRD: "Surinamese Dollar",
  SSP: "South Sudanese Pound",
  STN: "São Tomé & Príncipe Dobra",
  SVC: "Salvadoran Colón",
  SYP: "Syrian Pound",
  SZL: "Swazi Lilangeni",
  THB: "Thai Baht",
  TJS: "Tajikistani Somoni",
  TMT: "Turkmenistani Manat",
  TND: "Tunisian Dinar",
  TOP: "Tongan Paʻanga",
  TRY: "Turkish Lira",
  TTD: "Trinidad & Tobago Dollar",
  TWD: "New Taiwan Dollar",
  TZS: "Tanzanian Shilling",
  UAH: "Ukrainian Hryvnia",
  UGX: "Ugandan Shilling",
  USD: "US Dollar",
  UYU: "Uruguayan Peso",
  UZS: "Uzbekistani Som",
  VES: "Venezuelan Bolívar",
  VND: "Vietnamese Dong",
  VUV: "Vanuatu Vatu",
  WST: "Samoan Tala",
  XAF: "Central African CFA Franc",
  XCD: "East Caribbean Dollar",
  XCG: "Caribbean Guilder",
  XOF: "West African CFA Franc",
  XPF: "CFP Franc",
  YER: "Yemeni Rial",
  ZAR: "South African Rand",
  ZMW: "Zambian Kwacha",
  ZWG: "Zimbabwean Gold"
};
var POPULAR_CURRENCIES = [
  "AUD",
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "NZD",
  "JPY",
  "CHF",
  "CNY",
  "HKD",
  "SGD",
  "INR",
  "MXN",
  "BRL",
  "ZAR",
  "SEK",
  "NOK",
  "DKK",
  "KRW",
  "THB"
];
var OTHER_CURRENCIES = Object.keys(CURRENCY_NAMES).filter(
  (code) => !POPULAR_CURRENCIES.includes(code)
);
var NO_DECIMALS = new Set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" "));
var THREE_DECIMALS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));
function currencyDecimals(currency) {
  const code = currency?.toUpperCase() ?? "";
  if (NO_DECIMALS.has(code)) return 0;
  return THREE_DECIMALS.has(code) ? 3 : 2;
}
function isListed(currency) {
  return Object.hasOwn(CURRENCY_NAMES, currency.toUpperCase());
}
function shiftPoint(n, places) {
  const [digits, exponent = "0"] = String(n).split("e");
  return Number(`${digits}e${Number(exponent) + places}`);
}
function roundMoney(n, currency) {
  const decimals = currencyDecimals(currency);
  return Math.sign(n) * shiftPoint(Math.round(shiftPoint(Math.abs(n), decimals)), -decimals) || 0;
}
function capAmount(amount, currency) {
  if (!isListed(currency)) return amount;
  return roundMoney(amount, currency);
}
function amountStep(currency, saved) {
  const code = currency || "AUD";
  if (!isListed(code)) return "any";
  const amount = Number(saved ?? 0);
  if (Number.isFinite(amount) && capAmount(amount, code) !== amount) return "any";
  return (10 ** -currencyDecimals(code)).toFixed(currencyDecimals(code));
}
var CURRENCY_REGIONS = {
  AUD: "AU",
  USD: "US",
  EUR: "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK",
  GBP: "GB",
  CAD: "CA",
  NZD: "NZ",
  JPY: "JP",
  CHF: "CH LI",
  CNY: "CN",
  HKD: "HK",
  SGD: "SG",
  INR: "IN",
  MXN: "MX",
  BRL: "BR",
  ZAR: "ZA",
  SEK: "SE",
  NOK: "NO",
  DKK: "DK",
  KRW: "KR",
  THB: "TH"
};
function suggestedCurrency(acceptLanguage) {
  const language = (acceptLanguage ?? "").split(/[,;]/)[0].trim();
  let region;
  try {
    region = new Intl.Locale(language).region;
  } catch {
    return "";
  }
  const match = Object.entries(CURRENCY_REGIONS).find(([, regions]) => regions.split(" ").includes(region ?? ""));
  return match?.[0] ?? "";
}

// src/lib/money.ts
var DEFAULT_REGION = "en-AU";
function moneyInputValue(amount, currency) {
  if (amount == null) return "";
  const padded = amount.toFixed(currencyDecimals(currency));
  return Number(padded) === amount ? padded : String(amount);
}
function formatCurrency(amount, currency, fractionDigits = currencyDecimals(currency), region = DEFAULT_REGION, { showCode = false } = {}) {
  if (amount == null) return "—";
  try {
    const opts = {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits
    };
    if (showCode) opts.currencyDisplay = "code";
    return new Intl.NumberFormat(region, opts).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(fractionDigits)}`;
  }
}
var BILLING_LABELS = {
  WEEKLY: "Weekly",
  FORTNIGHTLY: "Fortnightly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ANNUALLY: "Annually",
  ONE_OFF: "One-off"
};
var COST_PERIOD = /* @__PURE__ */ new Map([
  ["WEEKLY", "a week"],
  ["FORTNIGHTLY", "a fortnight"],
  ["MONTHLY", "a month"],
  ["QUARTERLY", "a quarter"],
  ["ANNUALLY", "a year"],
  ["ONE_OFF", "one-off"]
]);
function formatCostPerPeriod(amount, billingFrequency) {
  const period = billingFrequency ? COST_PERIOD.get(billingFrequency) : void 0;
  return period ? `${amount} ${period}` : amount;
}
function monthlyEquivalent(cost, frequency) {
  if (cost == null || frequency == null) return 0;
  switch (frequency) {
    case "WEEKLY":
      return cost * 52 / 12;
    case "FORTNIGHTLY":
      return cost * 26 / 12;
    case "MONTHLY":
      return cost;
    case "QUARTERLY":
      return cost / 3;
    case "ANNUALLY":
      return cost / 12;
    default:
      return 0;
  }
}
function yearlyCostText(contract, region) {
  if (contract.cost == null) return "";
  const monthly = monthlyEquivalent(contract.cost, contract.billingFrequency);
  return monthly > 0 ? `${formatCurrency(monthly * 12, contract.currency, void 0, region)} a year` : formatCurrency(contract.cost, contract.currency, void 0, region);
}
function fxPairKey(from, to) {
  return `${from}_${to}`;
}
function convertAmount(amount, from, to, rateMap) {
  if (from === to) return amount;
  const rate = rateMap.get(fxPairKey(from, to));
  return rate != null ? amount * rate : null;
}

// src/lib/contractCategories.ts
var CATEGORY_LABELS = {
  RENTAL: "Rental",
  CAR_INSURANCE: "Car insurance",
  REGISTRATION: "Vehicle registration",
  HOME_INSURANCE: "Home insurance",
  STRATA_INSURANCE: "Strata / body corporate insurance",
  HEALTH_INSURANCE: "Health insurance",
  LIFE_INSURANCE: "Life insurance",
  UTILITY: "Utility",
  TELECOM: "Telecom",
  SUBSCRIPTION: "Subscription",
  LOAN: "Loan",
  WARRANTY: "Warranty",
  OTHER: "Other"
};

// src/lib/spend.ts
var FAR_FUTURE = new Date(Date.UTC(9999, 0, 1));
function buildCategoryBreakdown(contracts, targetCurrency, rateMap) {
  const totals = /* @__PURE__ */ new Map();
  for (const c of contracts) {
    const converted = c.cost != null ? convertAmount(c.cost, c.currency, targetCurrency, rateMap) : null;
    if (converted == null) continue;
    const amount = monthlyEquivalent(converted, c.billingFrequency);
    if (amount <= 0) continue;
    totals.set(c.category, (totals.get(c.category) ?? 0) + amount);
  }
  return [...totals.entries()].map(([category, monthlyTotal]) => ({ category, monthlyTotal })).sort((a, b) => b.monthlyTotal - a.monthlyTotal);
}
function monthlySpend(contracts, targetCurrency, rateMap) {
  const unconverted = /* @__PURE__ */ new Set();
  let total = 0;
  for (const c of contracts) {
    if (c.cost == null) continue;
    const converted = convertAmount(c.cost, c.currency, targetCurrency, rateMap);
    if (converted == null) {
      unconverted.add(c.currency);
      continue;
    }
    total += monthlyEquivalent(converted, c.billingFrequency);
  }
  return { total, unconvertedCurrencies: [...unconverted].sort() };
}
var DAY_MS2 = 24 * 60 * 60 * 1e3;

// src/lib/contractTerms.ts
var DEFAULT_TERM_MONTHS = 12;
function parts(day) {
  const [y, m, d] = day.split("-").map(Number);
  return [y, m, d];
}
function isRealDay(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addMonths(value, 0) === value;
}
function wholeMonthsBetween(from, to) {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  if (fd !== td) return null;
  const months = (ty - fy) * 12 + (tm - fm);
  return months > 0 ? months : null;
}
function renewalRefusal(contract) {
  if (contract.status === "CANCELLED") return "A cancelled contract can't be renewed. Mark it as active first.";
  if (contract.renewalType === "FIXED_TERM") return "A fixed-term contract ends rather than renews.";
  if (!contract.endDate) return "Set the contract's end date before renewing it.";
  return null;
}
function nextTermDates(current, options = {}) {
  const end = calendarDayOf(current.endDate);
  if (!end) return { startDate: null, endDate: null };
  const nextStart = addDays(end, 1);
  const start = calendarDayOf(current.startDate);
  const months = !start || start > end ? DEFAULT_TERM_MONTHS : wholeMonthsBetween(start, nextStart);
  const term = (k2) => months ? {
    startDate: addMonths(nextStart, months * k2),
    endDate: addDays(addMonths(nextStart, months * (k2 + 1)), -1)
  } : (() => {
    const length = daysBetween(start ?? end, end);
    const termStart = addDays(nextStart, (length + 1) * k2);
    return { startDate: termStart, endDate: addDays(termStart, length) };
  })();
  let k = 0;
  const target = options.rollForwardTo;
  while (target && k < 1e4 && (term(k).endDate ?? target) < target) k += 1;
  return term(k);
}
var PAPERWORK_CATEGORIES = /* @__PURE__ */ new Set(["POLICY", "RENTAL_AGREEMENT"]);
function paperworkRank(category) {
  if (category && PAPERWORK_CATEGORIES.has(category)) return 0;
  if (!category || category === "OTHER") return 1;
  return 2;
}
function pickTermDocument(candidates) {
  const [best] = [...candidates].sort(
    (a, b) => paperworkRank(a.category) - paperworkRank(b.category) || b.uploadedAt.getTime() - a.uploadedAt.getTime()
  );
  return best?.id ?? null;
}
function termCostChange(current, previous) {
  if (!previous) return null;
  if (current.cost == null || previous.cost == null || previous.cost <= 0) return null;
  if (current.currency !== previous.currency) return null;
  if ((current.billingFrequency ?? null) !== (previous.billingFrequency ?? null)) return null;
  return (current.cost - previous.cost) / previous.cost;
}
var BILLING = new Map(Object.entries(BILLING_LABELS));
function formatTermCostChange(change) {
  const percent = Math.round(change * 100);
  if (percent === 0) return "Same as prior term";
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}% vs prior term`;
}

// src/lib/warrantyLength.ts
var MAX_WARRANTY_MONTHS = 600;
function warrantyMonths(text) {
  if (!text || !/^\d+$/.test(text.trim())) return null;
  const months = Number(text.trim());
  return months >= 1 && months <= MAX_WARRANTY_MONTHS ? months : null;
}
function warrantyEndFromLength(purchaseDate, months) {
  return isRealDay(purchaseDate) ? addMonths(purchaseDate, months) : null;
}

// src/lib/covers.ts
var COVERED_FIELD = /* @__PURE__ */ new Map([
  ["CAR_INSURANCE", "insuranceExpiry"],
  ["REGISTRATION", "regoExpiry"]
]);
function coveredFieldOf(category) {
  return COVERED_FIELD.get(category) ?? null;
}
function isCovering(contract) {
  return contract.deletedAt == null && contract.status !== "CANCELLED" && !contract.extractionPending && contract.endDate != null && COVERED_FIELD.has(contract.category);
}
function compareCovers(a, b) {
  return a.endDate.getTime() - b.endDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}
function vehicleCovers(contracts) {
  const winners = /* @__PURE__ */ new Map();
  const counts = /* @__PURE__ */ new Map();
  for (const contract of contracts) {
    if (!isCovering(contract)) continue;
    const field = coveredFieldOf(contract.category);
    counts.set(field, (counts.get(field) ?? 0) + 1);
    const current = winners.get(field);
    if (!current || compareCovers(contract, current) > 0) winners.set(field, contract);
  }
  return [...winners].map(([field, c]) => ({
    field,
    contract: { id: c.id, title: c.title, provider: c.provider },
    date: c.endDate,
    count: counts.get(field) ?? 1,
    fixedTerm: c.renewalType === "FIXED_TERM"
  }));
}
function coveredFieldsOf(covers) {
  return covers.map((c) => c.field);
}
function fixedTermCoverEndsOf(covers) {
  return Object.fromEntries(covers.filter((c) => c.fixedTerm).map((c) => [c.field, c.date]));
}
function isCoveringTenancy(contract, leaseEnd) {
  if (!contract) return false;
  const end = calendarDayOf(contract.endDate);
  return contract.deletedAt == null && contract.status !== "CANCELLED" && !contract.extractionPending && end != null && end === calendarDayOf(leaseEnd);
}

// src/lib/dueRecords.ts
function vehicleDueRecord(row) {
  const covers = vehicleCovers(row.contracts);
  return {
    kind: "vehicle",
    regoExpiry: row.regoExpiry,
    insuranceExpiry: row.insuranceExpiry,
    nextServiceDue: row.nextServiceDue,
    reminderDaysBefore: row.reminderDaysBefore,
    coveredFields: coveredFieldsOf(covers),
    fixedTermCoverEnds: fixedTermCoverEndsOf(covers),
    archivedAt: row.archivedAt,
    snoozedUntil: row.snoozedUntil,
    snoozedFor: row.snoozedFor
  };
}
function tenancyDueRecord(row) {
  const covered = isCoveringTenancy(row.contract, row.leaseEnd);
  return {
    kind: "tenancy",
    leaseEnd: row.leaseEnd,
    reminderDaysBefore: row.reminderDaysBefore,
    ...covered ? {
      coveredFields: ["leaseEnd"],
      ...row.contract.renewalType === "FIXED_TERM" ? { fixedTermCoverEnds: { leaseEnd: row.contract.endDate } } : {}
    } : {}
  };
}
var time = (date) => date ? date.getTime() : Number.NEGATIVE_INFINITY;
function compareLeases(a, b) {
  return time(a.leaseStart) - time(b.leaseStart) || time(a.leaseEnd) - time(b.leaseEnd) || a.createdAt.getTime() - b.createdAt.getTime();
}
function currentTenancy(property) {
  if (property.archivedAt != null) return null;
  const live = property.rentalAgreements.filter((a) => a.deletedAt == null);
  if (!property.isRented || live.length === 0) return null;
  return live.reduce((current, a) => compareLeases(a, current) > 0 ? a : current);
}

// src/lib/recordFilters.ts
function contractMissingParts(row) {
  if (row.deletedAt != null || row.status === "CANCELLED") return [];
  const parts2 = [];
  if (row.endDate == null && row.renewalType !== "AUTO_RENEW") parts2.push("No end date");
  if (row.cost != null && row.billingFrequency == null) parts2.push("No billing frequency");
  return parts2;
}
var LIVE_CONTRACT = { deletedAt: null };
var contractRules = {
  missingDetails: {
    where: LIVE_CONTRACT,
    matches: (row) => contractMissingParts(row).length > 0
  },
  review: {
    where: { ...LIVE_CONTRACT, extractionPending: true },
    matches: (row) => row.deletedAt == null && row.extractionPending
  },
  noDocument: {
    where: { ...LIVE_CONTRACT, documents: { none: { deletedAt: null } } },
    matches: (row) => row.deletedAt == null && row.documents.length === 0
  },
  important: {
    where: { ...LIVE_CONTRACT, documents: { some: { deletedAt: null, isImportant: true } } },
    matches: (row) => row.deletedAt == null && row.documents.some((d) => d.isImportant)
  }
};
function vehicleMissingParts(row) {
  if (row.deletedAt != null || row.archivedAt != null) return [];
  return row.vin == null && row.licensePlate == null ? ["No VIN or plate"] : [];
}
function productMissingParts(row) {
  if (row.deletedAt != null) return [];
  const parts2 = [];
  if (row.warrantyEndDate == null) parts2.push("No warranty end date");
  if (row.serialNumber == null && row.barcode == null) parts2.push("No serial number or barcode");
  return parts2;
}
var LIVE_PRODUCT = { deletedAt: null };
var productRules = {
  missingDetails: {
    where: LIVE_PRODUCT,
    matches: (row) => productMissingParts(row).length > 0
  },
  review: {
    where: { ...LIVE_PRODUCT, extractionPending: true },
    matches: (row) => row.deletedAt == null && row.extractionPending
  },
  noDocument: {
    where: { ...LIVE_PRODUCT, documents: { none: { deletedAt: null } } },
    matches: (row) => row.deletedAt == null && row.documents.length === 0
  },
  important: {
    where: { ...LIVE_PRODUCT, documents: { some: { deletedAt: null, isImportant: true } } },
    matches: (row) => row.deletedAt == null && row.documents.some((d) => d.isImportant)
  }
};
function inventoryMissingParts(row) {
  return row.deletedAt == null && row.serialNumber == null ? ["No serial number"] : [];
}
function itemMissingParts(row) {
  if (row.deletedAt != null || row.archivedAt != null) return [];
  const parts2 = [];
  if (row.warranty && row.warranty.endDate == null) parts2.push("No warranty end date");
  if (row.serialNumber == null && row.barcode == null) parts2.push("No serial number or barcode");
  return parts2;
}
var LIVE_ITEM = { deletedAt: null, archivedAt: null };
var itemRules = {
  missingDetails: {
    where: LIVE_ITEM,
    matches: (row) => itemMissingParts(row).length > 0
  },
  review: {
    where: { ...LIVE_ITEM, extractionPending: true },
    matches: (row) => row.deletedAt == null && row.archivedAt == null && row.extractionPending
  },
  noDocument: {
    where: { ...LIVE_ITEM, documents: { none: { deletedAt: null } } },
    matches: (row) => row.deletedAt == null && row.archivedAt == null && row.documents.length === 0
  },
  important: {
    where: { ...LIVE_ITEM, documents: { some: { deletedAt: null, isImportant: true } } },
    matches: (row) => row.deletedAt == null && row.archivedAt == null && row.documents.some((d) => d.isImportant)
  }
};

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

// src/lib/needsAttention.ts
function attentionGroups(record, ctx) {
  const entries = activeSnoozeUntil(record, ctx.today) ? [] : dueEntries(record, ctx);
  return {
    due: entries.filter(isDue),
    newEndDate: entries.find((entry) => entry.state === "needs-new-end-date") ?? null,
    needsReview: record.extractionPending === true
  };
}

// src/lib/items/mergeSources.ts
function present(value) {
  return value !== null && value !== void 0 && value !== "";
}
function equal(a, b) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}
function mergeItemSources(product, inventoryItems) {
  const sorted = [...inventoryItems].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const conflicts = [];
  const merge = (name, read) => {
    const values = [...sorted, product].map(read).filter(present);
    if (values.length > 1 && values.some((value) => !equal(value, values[0]))) conflicts.push(name);
    return values[0];
  };
  const fields = {
    description: merge("description", (source) => source.description),
    manufacturer: merge("manufacturer", (source) => source.manufacturer),
    model: merge("model", (source) => source.model),
    serialNumber: merge("serialNumber", (source) => source.serialNumber),
    purchaseDate: merge("purchaseDate", (source) => source.purchaseDate),
    price: merge("price", (source) => source.price),
    currency: merge("currency", (source) => source.currency),
    notes: merge("notes", (source) => source.notes)
  };
  const deletedAt = [product.deletedAt, ...sorted.map((item) => item.deletedAt)].filter((date) => date instanceof Date).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  return { fields, inventoryItemIds: sorted.map((item) => item.id), deletedAt, conflicts };
}

// src/lib/contractCategoryGuess.ts
var RULES = [
  ["CAR_INSURANCE", /\b(car|motor|vehicle|auto)\s+(insurance|cover|policy)\b/i],
  ["STRATA_INSURANCE", /\b(strata|body corporate|sectional title)\b/i],
  ["HOME_INSURANCE", /\b(home|house|building|buildings|contents|household)\s+(?:and contents\s+|)(insurance|cover|policy)\b/i],
  ["HEALTH_INSURANCE", /\b(health|medical|hospital)\s+(insurance|cover|fund|aid|scheme)\b/i],
  ["LIFE_INSURANCE", /\b(life|funeral|income protection)\s+(insurance|cover|policy)\b/i],
  ["RENTAL", /\b(lease|tenancy|rental agreement|residential tenancy)\b/i],
  ["LOAN", /\b(loan|mortgage|home finance|vehicle finance)\b/i],
  // Before the bare utility and telecom words: "Mobile phone warranty" is a
  // warranty, not a phone plan (#519 review).
  ["WARRANTY", /\b(warranty|extended cover)\b/i],
  ["TELECOM", /\b(mobile|broadband|internet|fibre|fiber|nbn|phone plan|sim only|cellular)\b/i],
  ["UTILITY", /\b(electricity|energy|gas|water|power|utilities)\b/i],
  ["SUBSCRIPTION", /\b(subscription|membership|streaming|netflix|spotify|disney\+?|youtube premium)\b/i],
  // A bare "service plan" is a warranty only when nothing above names the
  // service: "Internet service plan" stays Telecom (#532 review).
  ["WARRANTY", /\bservice plan\b/i]
];
function guessContractCategory(...texts) {
  const text = texts.filter(Boolean).join(" ");
  if (!text.trim()) return void 0;
  const guess = RULES.find(([, pattern]) => pattern.test(text))?.[0];
  return guess === "WARRANTY" ? void 0 : guess;
}

// src/lib/documents/textHeuristics.ts
var MONTHS2 = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12"
};
function toIsoDate(day, month, year) {
  const y = year.length === 2 ? `20${year}` : year;
  const d = Number(day);
  const m = Number(month);
  if (m < 1 || m > 12 || d < 1 || d > 31) return void 0;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return Number.isNaN(new Date(iso).getTime()) ? void 0 : iso;
}
function matchDate(text) {
  const numeric = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/);
  if (numeric) {
    const iso = toIsoDate(numeric[1], numeric[2], numeric[3]);
    if (iso) return iso;
  }
  const iso8601 = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso8601) {
    const iso = toIsoDate(iso8601[3], iso8601[2], iso8601[1]);
    if (iso) return iso;
  }
  const monthName = text.match(
    /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i
  );
  if (monthName) {
    const month = MONTHS2[monthName[2].toLowerCase()];
    const iso = toIsoDate(monthName[1], month, monthName[3]);
    if (iso) return iso;
  }
  return void 0;
}
var LEADING_DATE = /^[\s:#|.,–—-]*(?:\([dmy\s/.-]+\)[\s:]*|)(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s.,]+|)(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4}|\d{1,2} +\d{1,2} +20\d{2})\b/i;
function leadingDate(text) {
  const date = LEADING_DATE.exec(text)?.[1];
  return date && matchDate(date.replace(/^(\d+) +(\d+) +(\d+)$/, "$1/$2/$3"));
}
function findLabeledDate(text, labels) {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!labels.test(line)) continue;
    const window = lines.slice(i, i + 2).join(" ");
    const iso = matchDate(window);
    if (iso) return iso;
  }
  return void 0;
}
var MAX_LABELED_LINE_LENGTH = 500;
var MAX_LABELED_LINES_TRIED = 200;
function findLabeledValue(text, labels, valuePattern) {
  let tried = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_LABELED_LINE_LENGTH) continue;
    if (!labels.test(line)) continue;
    if (++tried > MAX_LABELED_LINES_TRIED) return void 0;
    const match = line.match(valuePattern);
    if (match) return match[1].trim();
  }
  return void 0;
}
var AMOUNT_PATTERN = /(\b(?:[A-Z]{3}|[Kk]r\.?)|[$£€¥]|\bR(?=[^\S\r\n]?\d))[^\S\r\n]*(\d{1,3}([,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\3\d\d\d)*(?:(?!\3)[.,]\d+|)|\d{1,3} \d{3}(?: \d\d\d)*(?:[.,]\d+|(?=[^\S\r\n]*(?:[\r\n]|$|[^\w\s])))|\d+(?:[.,]\d+|))(?!\d)/g;
var AMOUNT_BEFORE_CODE_PATTERN = /(?:^|[^\w,.'\u2019/$£€¥-])(\d{1,3}([ ,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\2\d\d\d){0,5}(?:(?!\2)[.,]\d+|)|\d+(?:[.,]\d+|))[^\S\r\n]*([A-Z]{3}|[Kk]r)\b(?=[^\S\r\n]*(\d[\d.,]*)(?![\d.,]|[^\S\r\n]?%)|)/g;
var SPACES = /[ '\u2019\u00A0\u2009\u202F]/g;
var MALFORMED_TAIL = /[.,'\u2019]\d/y;
var PERCENT_TAIL = /[^\S\r\n]?%/y;
var REFERENCE_TAIL = /[A-Za-z]|[^\S\r\n]?[A-Za-z]\d/y;
var NAME_OR_DATE_TAIL = /[A-Za-z]|[/:-]\d/y;
var PLAIN_MARKS = /* @__PURE__ */ new Set(["$", "£", "€", "¥", "AUD", "USD", "NZD", "GBP", "EUR", "JPY", "ZAR"]);
var WORD_CODES = new Set("ALL AMD BAM BOB COP CUP CVE GEL MAD MOP PEN RON SDG SOS TOP TRY".split(" "));
var CODE_AFTER_AMOUNT = /[^\S\r\n]*([A-Z]{3})\b(?![^\S\r\n]*(?:[$£€¥]|\d(?![\d.,]*[^\S\r\n]?%)))/y;
var CODE_BEFORE_MARK = /(\d[^\S\r\n]*|)\b([A-Z]{3})[^\S\r\n]*$/;
var CLEAR = 0;
var RAND = 1;
var POSSIBLE = 2;
var UNLIKELY = 3;
function followedBy(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.test(text);
}
function isCurrencyMark(mark) {
  return PLAIN_MARKS.has(mark) || /^(?:R|kr\.?)$/i.test(mark) || Object.hasOwn(CURRENCY_NAMES, mark);
}
function isGrouped(parts2, separator, mark) {
  if (parts2.length > 2) return true;
  if (parts2[0] === "0" || parts2[0].length > 3 || parts2[1].length !== 3) return false;
  return currencyDecimals(mark) !== 3 || separator === "," && mark !== "TND";
}
function normaliseNumber(raw, mark) {
  const digits = raw.replace(SPACES, "");
  const lastDot = digits.lastIndexOf(".");
  const lastComma = digits.lastIndexOf(",");
  let whole;
  let fraction;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    whole = digits.slice(0, decimalAt).replace(/[.,]/g, "");
    fraction = digits.slice(decimalAt + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts2 = digits.split(/[.,]/);
    if (isGrouped(parts2, lastDot >= 0 ? "." : ",", mark)) {
      whole = parts2.join("");
    } else {
      whole = parts2[0];
      fraction = parts2[1];
    }
  } else {
    whole = digits;
  }
  if (fraction === void 0 || currencyDecimals(mark === "¥" ? "JPY" : mark) === 0) return whole;
  return `${whole}.${fraction}`;
}
function rankBesideCode(mark, number) {
  const isWord = WORD_CODES.has(mark);
  if (/\D/.test(number)) return isWord ? POSSIBLE : CLEAR;
  return isWord || /^0\d/.test(number) ? void 0 : POSSIBLE;
}
function rankRand(number, text, end) {
  if (/^0\d/.test(number) || followedBy(REFERENCE_TAIL, text, end)) return void 0;
  return /^\d$/.test(number) && text[end - 2] === "R" ? UNLIKELY : RAND;
}
function rankAfterMark(mark, number, text, end) {
  if (mark === "R") return rankRand(number, text, end);
  if (PLAIN_MARKS.has(mark)) return CLEAR;
  if (/^\d+$/.test(number) && followedBy(NAME_OR_DATE_TAIL, text, end)) return void 0;
  return rankBesideCode(mark, number);
}
function currencyOfMark(mark, text, at, end) {
  if (mark === "£") return "GBP";
  if (mark === "€") return "EUR";
  if (Object.hasOwn(CURRENCY_NAMES, mark)) return mark;
  CODE_AFTER_AMOUNT.lastIndex = end;
  const before = CODE_BEFORE_MARK.exec(text.slice(Math.max(0, at - 40), at));
  const codes = [CODE_AFTER_AMOUNT.exec(text)?.[1], before?.[1] ? void 0 : before?.[2]];
  return codes.find((code) => code !== void 0 && Object.hasOwn(CURRENCY_NAMES, code) && !WORD_CODES.has(code));
}
function amountsAfterMarks(text) {
  const amounts = [];
  for (const match of text.matchAll(AMOUNT_PATTERN)) {
    const [whole, mark] = match;
    const at = match.index;
    let number = match[2];
    let end = at + whole.length;
    if (followedBy(PERCENT_TAIL, text, end)) {
      const lead = /^\d{1,3}(?= \d)/.exec(number)?.[0];
      if (!lead) continue;
      end -= number.length - lead.length;
      number = lead;
    }
    if (!isCurrencyMark(mark) || followedBy(MALFORMED_TAIL, text, end)) continue;
    const rank = rankAfterMark(mark, number, text, end);
    if (rank === void 0) continue;
    amounts.push({ at, value: normaliseNumber(number, mark), rank, currency: currencyOfMark(mark, text, at, end) });
  }
  return amounts;
}
function isYearOrRun(number, text, start) {
  if (/[.,'\u2019]/.test(number)) return false;
  if (/^(?:(?:19|20)\d\d$|0\d)/.test(number)) return true;
  const before = text.slice(Math.max(0, start - 12), start);
  if (/(?:\d{4}-\d\d-\d\d|[/:.,]\d+)[ \u00A0\u2009\u202F]$/.test(before)) return false;
  return /(?:\d\)?[ \u00A0\u2009\u202F]|\+)$/.test(before);
}
function amountsBeforeCodes(text) {
  const amounts = [];
  for (const match of text.matchAll(AMOUNT_BEFORE_CODE_PATTERN)) {
    const [, number, , mark, next] = match;
    if (!isCurrencyMark(mark)) continue;
    if (next && (/^\d+$/.test(number) || /[.,]\d/.test(next))) continue;
    if (isYearOrRun(number, text, match.index + (/^\d/.test(match[0]) ? 0 : 1))) continue;
    const rank = rankBesideCode(mark, number);
    if (rank === void 0) continue;
    const currency = Object.hasOwn(CURRENCY_NAMES, mark) ? mark : void 0;
    amounts.push({ at: match.index, value: normaliseNumber(number, mark), rank, currency });
  }
  return amounts;
}
function readAmount(text) {
  return [...amountsAfterMarks(text), ...amountsBeforeCodes(text)].sort((a, b) => a.rank - b.rank || a.at - b.at)[0];
}
function readLabeledAmount(text, labels) {
  let possible;
  for (const line of text.split(/\r?\n/)) {
    if (!labels.test(line)) continue;
    const amount = readAmount(line);
    if (!amount) continue;
    if (amount.rank !== POSSIBLE) return amount;
    possible ??= amount;
  }
  return possible;
}
function findCost(text) {
  return readCost(text)?.value;
}
function findCostCurrency(text) {
  return readCost(text)?.currency;
}
function sharedCurrency(amounts) {
  const currencies = new Set(amounts.filter((amount) => amount !== void 0).map((amount) => amount.currency));
  return currencies.size === 1 ? [...currencies][0] : void 0;
}
function readCost(text) {
  const priority = /(total|amount due|balance due|premium|monthly fee|amount payable|payment)/i;
  let best;
  for (const line of text.split(/\r?\n/)) {
    const amount = readAmount(line);
    if (!amount) continue;
    const order = (priority.test(line) ? 0 : 2) + (amount.rank === POSSIBLE ? 1 : 0);
    if (order === 0) return amount;
    if (!best || order < best.order) best = { amount, order };
  }
  return best?.amount;
}
function findEmail(text) {
  return text.match(/(?:^|[^\w.+-])([\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,190})(?![\w.-])/)?.[1];
}
function findPhone(text) {
  const pattern = /(\+?\d[\d\s().-]{6,}\d)/;
  const hasSeparator = (value) => /[\s().-]/.test(value);
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!/(phone|tel\.?|mobile|fax|contact)/i.test(line)) continue;
    const match = line.match(pattern);
    if (match && hasSeparator(match[1])) return match[1].trim();
  }
  for (const line of lines) {
    const match = line.match(pattern);
    if (match && hasSeparator(match[1])) return match[1].trim();
  }
  return void 0;
}
function findCompanyLine(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 1 && line.length < 80);
  const companyLine = lines.find(
    (line) => !/\$|gst|total|balance due|amount due/i.test(line) && /(pty ltd|ltd\.?|inc\.?|llc|limited|insurance|telecom|energy|utilities)/i.test(line)
  );
  return (companyLine ?? lines[0])?.slice(0, 200);
}

// src/lib/documents/leaseHeuristics.ts
function matchLeaseDate(text) {
  const standard = matchDate(text);
  if (standard) return standard;
  const spaced = text.match(/\b(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\b/);
  if (spaced) {
    const d = Number(spaced[1]);
    const m = Number(spaced[2]);
    const y = spaced[3];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return void 0;
}
function findLabeledLeaseDate(text, labels) {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!labels.test(line)) continue;
    const window = lines.slice(i, i + 2).join(" ");
    const iso = matchLeaseDate(line) ?? matchLeaseDate(window);
    if (iso) return iso;
  }
  return void 0;
}
function extractTenantName(text) {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!/\bTenant\b/i.test(line)) continue;
    const block = lines.slice(i, i + 10).join(" ");
    const given = block.match(/Given\s+name[:\s]+([A-Za-z'-]+)/i)?.[1]?.trim();
    const family = block.match(/Family\s+name[:\s]+([A-Za-z'-]+)/i)?.[1]?.trim();
    const parts2 = [given, family].filter(Boolean);
    if (parts2.length > 0) return parts2.join(" ");
  }
  return void 0;
}
function heuristicExtract(text) {
  const weeklyRent = readLabeledAmount(text, /(rent\s+is|weekly\s+rent|rent\s+per\s+week)/i) ?? readLabeledAmount(text, /\brent\b/i);
  const bondAmount = readLabeledAmount(text, /(security\s+bond|bond\s+of|bond\s+amount)/i) ?? readLabeledAmount(text, /\bbond\b/i);
  return {
    weeklyRent: weeklyRent?.value,
    bondAmount: bondAmount?.value,
    currency: sharedCurrency([weeklyRent, bondAmount]),
    leaseStart: findLabeledLeaseDate(text, /(starting\s+on|commencement|lease\s+start|from\s+date)/i),
    leaseEnd: findLabeledLeaseDate(text, /(ending\s+on|expiry|lease\s+end|end\s+date)/i),
    tenantName: extractTenantName(text)
  };
}
function normaliseAmount(val) {
  if (!val) return void 0;
  return val.replace(/,/g, "");
}
function normaliseFields(fields) {
  return {
    ...fields,
    weeklyRent: normaliseAmount(fields.weeklyRent),
    bondAmount: normaliseAmount(fields.bondAmount)
  };
}

// src/lib/documents/contractHeuristics.ts
var FREQUENCY_WORDS = [
  ["WEEKLY", /\bweekly\b/],
  ["MONTHLY", /\bmonthly\b/],
  ["QUARTERLY", /\bquarterly\b/],
  ["ANNUALLY", /\b(annual(ly)?|yearly|per annum|p\.a\.)\b/],
  ["ONE_OFF", /\bone[\s-]?(off|time)\b/]
];
var AMOUNT_LINE = /(total|amount due|balance due|premium|monthly fee|amount payable|payment).*\d/i;
function beforeRate(line) {
  let at = line.indexOf("%");
  if (at < 0) return line;
  if (/\s/.test(line[at - 1] ?? "")) at--;
  while (/[\d.,]/.test(line[at - 1] ?? "")) at--;
  return line.slice(0, at);
}
var MARKED_AMOUNT = /(?:[$£€¥]|\b(?:AUD|USD|NZD|GBP|EUR|JPY|ZAR|R))[^\S\r\n]?\d/;
function statesAmount(line) {
  if (AMOUNT_LINE.test(beforeRate(line))) return true;
  const rate = line.indexOf("%");
  return rate >= 0 && AMOUNT_LINE.test(line) && MARKED_AMOUNT.test(line.slice(rate + 1));
}
function frequenciesIn(text) {
  const lower = text.toLowerCase();
  return FREQUENCY_WORDS.filter(([, word]) => word.test(lower)).map(([frequency]) => frequency);
}
function findBillingFrequency(text) {
  const all = frequenciesIn(text);
  if (all.length <= 1) return all[0];
  const onAmountLines = frequenciesIn(
    text.split(/\r?\n/).filter(statesAmount).join("\n")
  );
  return onAmountLines.length === 1 ? onAmountLines[0] : void 0;
}
function fillFromLeaseHeuristics(text, fields) {
  const lease = normaliseFields(heuristicExtract(text));
  return {
    ...fields,
    startDate: fields.startDate ?? lease.leaseStart,
    endDate: fields.endDate ?? lease.leaseEnd,
    cost: fields.cost ?? lease.weeklyRent,
    billingFrequency: fields.billingFrequency ?? (lease.weeklyRent ? "WEEKLY" : void 0),
    contactName: fields.contactName ?? lease.tenantName
  };
}
function heuristicExtract2(text) {
  const fields = {
    provider: findCompanyLine(text),
    contractNumber: findLabeledValue(
      text,
      /(account|policy|contract|reference|customer|member)\s*(no\.?|number|id)/i,
      /[:#]?\s*([A-Za-z0-9-/]{4,30})\s*$/
    ),
    startDate: findLabeledDate(
      text,
      /(start date|commencement|effective date|policy start|contract start|term start|cover start)/i
    ),
    endDate: findLabeledDate(
      text,
      /(end date|expiry|expiration|renewal date|valid until|valid to|policy end|contract end|term end|cover end)/i
    ),
    cost: findCost(text),
    currency: findCostCurrency(text),
    billingFrequency: findBillingFrequency(text),
    contactPhone: findPhone(text),
    contactEmail: findEmail(text)
  };
  return fillFromLeaseHeuristics(text, fields);
}

// src/lib/documents/invoiceHeuristics.ts
function findProductDescription(text) {
  return findLabeledValue(
    text,
    /(product|item)\s*(name|description)?\s*[:#]/i,
    /[:#]\s*(.{3,100})\s*$/
  );
}
var MANUFACTURER_PATTERN = /\b(?:(?:manufacturer|brand)(?:\s*name|)\s*[:#]|made by\b[:#]?)(?!\s*\d+\s*(?:months?|years?)\b)\s*([A-Za-z0-9&'.\- ]{2,60})\s*$/i;
var SERIAL_LABEL = /(?:serial\s*(?:no\.|no|number|)|s\/n|imei)/i;
function findManufacturer(text) {
  return findLabeledValue(text, /(manufacturer|brand|made by)/i, MANUFACTURER_PATTERN);
}
var WARRANTY_END_LABEL = /\b(?:warranty|guarantee)(?:\s+(?:period|cover|coverage)|)\s+(?:expires|expiry|expiration|ends?|valid\s+(?:until|to|till)|until)\b(?:\s+(?:date|on)\b|)/i;
function findWarrantyEndDate(text) {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const label = WARRANTY_END_LABEL.exec(line);
    if (!label) continue;
    const rest = line.slice(label.index + label[0].length);
    const next = lines[i + 1] ?? "";
    const iso = leadingDate(/^[\s:]*$/.test(rest) ? next : rest);
    if (iso) return iso;
  }
  return void 0;
}
function findWarrantyMonths(text) {
  const lengths = /* @__PURE__ */ new Set();
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_LABELED_LINE_LENGTH || !/\b(?:warranty|guarantee)\b/i.test(line)) continue;
    for (const [, printed, unit] of line.matchAll(/\b(\d[\d.,/½¼¾–-]*)[\s-]{0,3}(month|year)s?\b/gi)) {
      const count = printed.replace(/-+$/, "").replace(",", ".");
      const months = /^\d{1,3}(?:\.\d{1,2}|)$/.test(count) ? Number(count) * (unit.toLowerCase() === "year" ? 12 : 1) : NaN;
      if (!Number.isInteger(months)) return void 0;
      if (months > 0) lengths.add(months);
    }
  }
  return lengths.size === 1 ? String([...lengths][0]) : void 0;
}
function findModel(text) {
  return findLabeledValue(
    text,
    /model\s*(?:no\.|no|number|)\s*[:#]/i,
    /[:#]\s*([A-Za-z0-9-/]{2,40})\s*$/
  );
}
function findSerialNumber(text) {
  return findLabeledValue(
    text,
    SERIAL_LABEL,
    /[:#]?\s*([A-Za-z0-9-/]{4,40})\s*$/
  );
}
function heuristicExtract3(text) {
  return {
    vendor: findCompanyLine(text),
    manufacturer: findManufacturer(text),
    model: findModel(text),
    description: findProductDescription(text),
    serialNumber: findSerialNumber(text),
    purchaseDate: findLabeledDate(
      text,
      /(invoice date|purchase date|date of purchase|order date|tax invoice|receipt date)/i
    ),
    price: findCost(text),
    currency: findCostCurrency(text),
    warrantyEndDate: findWarrantyEndDate(text),
    warrantyMonths: findWarrantyMonths(text)
  };
}

// src/lib/notifications/reminderSchedule.ts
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
  if (!remindableState(entry) || thresholds.length === 0) return nothing();
  const crossed = thresholds.filter((t) => entry.daysLeft <= t);
  const current = crossed.length > 0 ? Math.min(...crossed) : null;
  const forChannel = (channel) => {
    const sent = new Set(
      sentLog.filter(
        (row) => row.status === "SENT" && row.channel === channel && row.field === entry.field && row.dueDate === entry.date
      ).map((row) => row.thresholdDays)
    );
    if (current != null && !sent.has(current)) return { sendNow: current, nextReminderOn: today };
    const ahead = thresholds.filter((t) => t < entry.daysLeft && !sent.has(t));
    const next = ahead.length > 0 ? addDays(entry.date, -Math.max(...ahead)) : null;
    return { sendNow: null, nextReminderOn: next != null && next > today ? next : null };
  };
  return {
    EMAIL: forChannel("EMAIL"),
    NTFY: forChannel("NTFY"),
    WEBHOOK: forChannel("WEBHOOK"),
    PUSH: forChannel("PUSH")
  };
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
return {
  BILLING_LABELS,
  CATEGORY_LABELS,
  CURRENCY_NAMES,
  MAX_COST_REVIEW_MONTHS,
  MAX_SNOOZE_DAYS,
  MAX_WARRANTY_MONTHS,
  OTHER_CURRENCIES,
  POPULAR_CURRENCIES,
  SNOOZE_PRESETS,
  activeSnoozeUntil,
  addDays,
  amountStep,
  attentionGroups,
  buildCategoryBreakdown,
  calendarDayOf,
  capAmount,
  contractFieldsFromText: heuristicExtract2,
  contractMissingParts,
  costReviewApplies,
  currentTenancy,
  daysBetween,
  dueEntries,
  formatCostPerPeriod,
  formatCurrency,
  formatDueDate,
  formatTermCostChange,
  guessContractCategory,
  householdDay,
  inventoryMissingParts,
  isDue,
  itemMissingParts,
  mergeItemSources,
  moneyInputValue,
  monthlySpend,
  nextTermDates,
  pickTermDocument,
  productFieldsFromText: heuristicExtract3,
  productMissingParts,
  reminderEntries,
  reminderPlan,
  reminderThresholds,
  renewalRefusal,
  shortMonthName,
  snoozeKey,
  suggestedCurrency,
  tenancyDueRecord,
  termCostChange,
  upcomingReminderDays,
  vehicleCovers,
  vehicleDueRecord,
  vehicleMissingParts,
  warrantyEndFromLength,
  warrantyMonths,
  yearlyCostText
};
})();
