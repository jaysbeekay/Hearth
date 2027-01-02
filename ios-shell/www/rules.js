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
  buildCategoryBreakdown,
  calendarDayOf,
  capAmount,
  contractMissingParts,
  costReviewApplies,
  currencyDecimals,
  daysBetween,
  dueEntries,
  formatCostPerPeriod,
  formatCurrency,
  formatDueDate,
  formatTermCostChange,
  householdDay,
  inventoryMissingParts,
  isDue,
  itemMissingParts,
  mergeItemSources,
  moneyInputValue,
  monthlySpend,
  nextTermDates,
  pickTermDocument,
  productMissingParts,
  reminderEntries,
  reminderPlan,
  reminderThresholds,
  renewalRefusal,
  shortMonthName,
  snoozeKey,
  suggestedCurrency,
  termCostChange,
  upcomingReminderDays,
  vehicleMissingParts,
  warrantyEndFromLength,
  warrantyMonths,
  yearlyCostText
};
})();
