/**
 * Every currency in use, from the ISO 4217 list published on 2026-09-17,
 * leaving out funds, metals and test codes, and VED (a second code for the
 * Venezuelan bolívar, VES). It's written out rather than read from
 * Intl.supportedValuesOf, which differs between runtimes (the server and the
 * browser would disagree) and still lists retired currencies.
 */
export const CURRENCY_NAMES: Record<string, string> = {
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
  ZWG: "Zimbabwean Gold",
};

/** The common currencies, which the app's selects list first. */
export const POPULAR_CURRENCIES = [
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
  "THB",
] as const;

/** The rest of what the selects offer, by code. */
export const OTHER_CURRENCIES: readonly string[] = Object.keys(CURRENCY_NAMES).filter(
  (code) => !(POPULAR_CURRENCIES as readonly string[]).includes(code),
);

/**
 * Whether the app's currency selects offer `code`. Server actions validate
 * against it too (the household currency, a member's preferred currency).
 */
export function isOfferedCurrency(code: unknown): code is string {
  return typeof code === "string" && Object.hasOwn(CURRENCY_NAMES, code);
}

// ISO 4217's minor units, where they aren't 2.
const NO_DECIMALS = new Set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" "));
const THREE_DECIMALS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));

/**
 * How many decimals a currency's amounts have: 2 for AUD, 0 for JPY, 3 for
 * KWD. 2 when there's no currency or it isn't a known code. Not taken from
 * Intl, where browsers disagree (HUF has 0 in some and 2 in others).
 */
export function currencyDecimals(currency: string | null | undefined): number {
  const code = currency?.toUpperCase() ?? "";
  if (NO_DECIMALS.has(code)) return 0;
  return THREE_DECIMALS.has(code) ? 3 : 2;
}

function isListed(currency: string): boolean {
  return Object.hasOwn(CURRENCY_NAMES, currency.toUpperCase());
}

/** Moves the decimal point in the number as written, which multiplying doesn't do exactly (1.005 * 100 is 100.49…). */
function shiftPoint(n: number, places: number): number {
  const [digits, exponent = "0"] = String(n).split("e");
  return Number(`${digits}e${Number(exponent) + places}`);
}

/**
 * `n` rounded to the currency's decimals (2 for AUD, 0 for JPY, 3 for KWD).
 * Halves round away from zero, as formatCurrency shows them.
 */
export function roundMoney(n: number, currency: string): number {
  const decimals = currencyDecimals(currency);
  return Math.sign(n) * shiftPoint(Math.round(shiftPoint(Math.abs(n), decimals)), -decimals) || 0;
}

/**
 * An amount as it's saved: rounded to its currency's decimals, so the figure
 * on screen is the figure the totals use. Only for whole amounts (a cost, a
 * price, a fee), not a unit price, quantity, rate or percentage. An amount in
 * a currency that isn't listed is left alone, since its decimals aren't known.
 */
export function capAmount(amount: number, currency: string): number {
  if (!isListed(currency)) return amount;
  return roundMoney(amount, currency);
}

/**
 * The `step` of an amount field, so the browser refuses more decimals than the
 * currency has. "any" when the saved amount is already finer, which would
 * otherwise block the form until someone changed it; capAmount rounds it.
 */
export function amountStep(currency: string | null | undefined, saved?: string | number | null): string {
  const code = currency || "AUD";
  if (!isListed(code)) return "any";
  const amount = Number(saved ?? 0);
  if (Number.isFinite(amount) && capAmount(amount, code) !== amount) return "any";
  return (10 ** -currencyDecimals(code)).toFixed(currencyDecimals(code));
}

// The regions whose own currency each one is.
const CURRENCY_REGIONS: Record<(typeof POPULAR_CURRENCIES)[number], string> = {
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
  THB: "TH",
};

/**
 * The currency of the browser's region, from its Accept-Language header
 * ("en-ZA,en;q=0.9" gives ZAR), or of the phone's, from its language ("en-ZA").
 * "" when the first language names no region or one whose currency isn't a
 * common one.
 */
export function suggestedCurrency(acceptLanguage: string | null): string {
  const language = (acceptLanguage ?? "").split(/[,;]/)[0].trim();
  let region: string | undefined;
  try {
    region = new Intl.Locale(language).region;
  } catch {
    return ""; // Not a language tag, such as "*".
  }
  const match = Object.entries(CURRENCY_REGIONS).find(([, regions]) => regions.split(" ").includes(region ?? ""));
  return match?.[0] ?? "";
}
