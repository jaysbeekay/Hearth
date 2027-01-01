// What a question to the standalone Assistant asks for.
//
// parseQuestion() turns the words into one of a few question types, or null
// when it isn't one, which the Assistant treats as a search. It never sees a
// record and never answers: app.js looks the answer up with the same rules the
// other screens use.
//
//   { type: "due", from, to, subject }     dates in a range (from null: any earlier day)
//   { type: "due", state, subject }        state "due" (due soon or overdue) or "overdue"
//   { type: "date", field, subject }       when something ends; field null: any date
//   { type: "spending", group, period }    a monthly or yearly total; group null: all
//   { type: "cost", subject }              what one thing costs
//   { type: "list", records, missing }     records of a kind, or those missing a detail
//   { type: "find", subject }              a record or Document
//
// `subject` is an array of words every match must have. Days are YYYY-MM-DD.
// tests/fixtures/assistant-questions.json has an example of each.
//
// Loaded by index.html before app.js (window.HearthAssistantQuestions), and by
// the unit tests through require(). Pure functions only.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HearthAssistantQuestions = api;
})(typeof self !== "undefined" ? self : this, function () {
  const DAY_MS = 86400000;
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const NUMBERS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, twelve: 12 };
  // Longest look ahead a question can ask for: ten years.
  const MAX_DAYS = 3660;

  // Words that carry no meaning of their own, in any question.
  const FILLER = new Set(
    ("a about all am an and any anything are at be been by can could coming did do does every everything for from get give going got had has have hearth " +
      "her his how i in is it its just list long many may me much my next no not now of off on or our out please see show soon still tell that " +
      "the their them there these they thing things this to under until up us was we what whats when whens where wheres which who will with would you your").split(" "),
  );

  // The date a question names, by the field Hearth keeps it in.
  const DATE_FIELDS = [
    [/^(?:registration|registrations|rego|regos)$/, "regoExpiry"],
    [/^(?:insurance|insured)$/, "insuranceExpiry"],
    [/^(?:service|services|serviced|servicing)$/, "nextServiceDue"],
    [/^(?:warranty|warranties)$/, "warrantyEndDate"],
    [/^(?:lease|tenancy)$/, "leaseEnd"],
    [/^(?:notice|cancel)$/, "noticeDeadline"],
  ];

  // Groups of Contract Categories a total can be asked for, most specific first.
  const SPENDING_GROUPS = [
    [/\b(?:car|vehicle|motor) insurance\b/, "car-insurance"],
    [/\b(?:home|house|contents|building) insurance\b/, "home-insurance"],
    [/\bhealth insurance\b|\bmedical aid\b/, "health-insurance"],
    [/\blife insurance\b/, "life-insurance"],
    [/\binsurances?\b/, "insurance"],
    [/\bsubscriptions?\b/, "subscriptions"],
    [/\butilit(?:y|ies)\b/, "utilities"],
    [/\bloans?\b/, "loans"],
    [/\brent\b/, "rent"],
  ];

  const RECORD_KINDS = [
    [/\bcontracts?\b/, "contracts"],
    [/\bwarrant(?:y|ies)\b/, "warranties"],
    [/\b(?:vehicles?|cars)\b/, "vehicles"],
    [/\bpropert(?:y|ies)\b/, "properties"],
    [/\b(?:items?|inventory)\b/, "items"],
    [/\btrips?\b/, "trips"],
  ];

  const ENDING = /\b(?:due|overdue|expir\w*|renew\w*|end|ends|ending|lapse\w*|runs?|running|finish\w*|coming up|upcoming)\b/;
  const MONEY = /\b(?:spend|spending|cost|costs|pay|paying|paid|price)\b/;

  function dayOf(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function utc(year, month, day) {
    return Date.UTC(year, month, day);
  }

  function monthRange(year, month) {
    return { from: dayOf(utc(year, month, 1)), to: dayOf(utc(year, month + 1, 0)) };
  }

  function daysAhead(count, unit) {
    return Math.min(count * { day: 1, week: 7, fortnight: 14 }[unit], MAX_DAYS);
  }

  function addMonths(year, month, day, count) {
    const last = new Date(utc(year, month + count + 1, 0)).getUTCDate();
    return utc(year, month + count, Math.min(day, last));
  }

  // The days a question is about, and the question without those words.
  function readRange(text, today) {
    const [year, monthNumber, day] = today.split("-").map(Number);
    const month = monthNumber - 1;
    const now = utc(year, month, day);
    const found = (match, range) => ({ range, rest: text.replace(match[0], " ") });

    let match = text.match(/\b(?:in|within|over|for)?\s*(?:the )?(?:next|coming|in|within) (\d{1,4}|a|one|two|three|four|five|six|twelve) (day|week|fortnight|month|year)s?\b/);
    if (match) {
      const count = NUMBERS[match[1]] ?? Number(match[1]);
      const end = match[2] === "month" || match[2] === "year"
        ? Math.min(addMonths(year, month, day, Math.min(count, 120) * (match[2] === "year" ? 12 : 1)), now + MAX_DAYS * DAY_MS)
        : now + daysAhead(count, match[2]) * DAY_MS;
      return found(match, { from: today, to: dayOf(end) });
    }

    match = text.match(/\b(?:today|tomorrow)\b/);
    if (match) {
      const only = dayOf(now + (match[0] === "tomorrow" ? DAY_MS : 0));
      return found(match, { from: only, to: only });
    }

    match = text.match(/\b(this|next) (week|month|year)\b/);
    if (match) {
      const step = match[1] === "next" ? 1 : 0;
      if (match[2] === "month") return found(match, monthRange(year, month + step));
      if (match[2] === "year") return found(match, { from: `${year + step}-01-01`, to: `${year + step}-12-31` });
      // Weeks start on Monday.
      const monday = now - ((new Date(now).getUTCDay() + 6) % 7) * DAY_MS + step * 7 * DAY_MS;
      return found(match, { from: dayOf(monday), to: dayOf(monday + 6 * DAY_MS) });
    }

    // "May" is a month only where it can't be the verb.
    match = [...text.matchAll(new RegExp(`\\b(?:(in|by|before|until|during|for|this|next) )?(${MONTH})(?: (20\\d\\d))?\\b`, "g"))]
      .find((candidate) => candidate[2] !== "may" || candidate[1] || candidate[3]);
    if (match) {
      const named = MONTHS.indexOf(match[2].slice(0, 3));
      const inYear = match[3] ? Number(match[3]) : named < month ? year + 1 : year;
      const range = monthRange(inYear, named);
      if (match[1] === "by" || match[1] === "until") range.from = today;
      if (match[1] === "before") {
        range.to = dayOf(utc(inYear, named, 0));
        range.from = today;
      }
      return found(match, range);
    }

    match = text.match(/\b(?:in|during) (20\d\d)\b/);
    if (match) return found(match, { from: `${match[1]}-01-01`, to: `${match[1]}-12-31` });
    return { range: null, rest: text };
  }

  // The words left once filler and the question's own words are gone.
  function subjectWords(text, ...drop) {
    return text.split(" ").filter((word) => word && !FILLER.has(word) && !drop.some((pattern) => pattern.test(word)));
  }

  function spendingQuestion(text) {
    const period = /\b(?:year|yearly|annual|annually)\b/.test(text) ? "year" : "month";
    const group = SPENDING_GROUPS.find(([pattern]) => pattern.test(text));
    const rest = group ? text.replace(group[0], " ") : text;
    const subject = subjectWords(rest, MONEY, /^(?:week|month|monthly|year|yearly|annual|annually|per|each|total|altogether|contracts?|bills?|average|money)$/);
    if (subject.length === 0) return { type: "spending", group: group ? group[1] : null, period };
    return { type: "cost", subject: subjectWords(text, MONEY, /^(?:month|monthly|year|yearly|annual|annually|per|each|total)$/) };
  }

  function listQuestion(text) {
    const kind = RECORD_KINDS.find(([pattern]) => pattern.test(text));
    if (!kind) return null;
    const missing = text.match(/\b(?:no|without|missing|(?:do not|dont|doesnt) have|need|needs)(?: an?| any| the| their)? (end dates?|documents?|files?|paperwork)\b/);
    const rest = (missing ? text.replace(missing[0], " ") : text).replace(kind[0], " ");
    if (subjectWords(rest, /^(?:active|current|count|number|own|track|tracked)$/).length > 0) return null;
    if (!missing && !/\b(?:how many|list|show|which|what)\b/.test(text)) return null;
    return { type: "list", records: kind[1], missing: !missing ? null : missing[1].startsWith("end") ? "endDate" : "documents" };
  }

  function dateField(text) {
    for (const word of text.split(" ")) {
      const field = DATE_FIELDS.find(([pattern]) => pattern.test(word));
      if (field) return field;
    }
    return null;
  }

  function parseQuestion(question, today) {
    const text = String(question ?? "")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (!text) return null;

    if (MONEY.test(text) || /\bhow much\b/.test(text)) return spendingQuestion(text);

    const list = listQuestion(text);
    if (list) return list;

    const { range, rest } = readRange(text, today);
    const field = dateField(rest);
    if (/\bwhens?\b|\bhow long\b/.test(text) || (/\bstill (?:under|in|covered|have)\b/.test(text) && field)) {
      const subject = subjectWords(rest, ENDING, /^(?:date|left|covered|need|needs|must|should)$/, ...(field ? [field[0]] : []));
      if (subject.length > 0 || field) return { type: "date", field: field ? field[1] : null, subject };
    }

    // One word is a search, unless it is the word for this.
    if ((ENDING.test(rest) && text.includes(" ")) || text === "due" || text === "overdue") {
      const subject = subjectWords(rest, ENDING, /^(?:dates?|need|needs|contracts?|renewals?)$/);
      if (range) return { type: "due", ...range, subject };
      return { type: "due", state: /\boverdue\b/.test(text) ? "overdue" : "due", subject };
    }

    const find = text.match(/^(?:where(?:s| is| are)?|find|show|open|look for|search for|do (?:i|we) have)\b/);
    if (find) {
      const subject = subjectWords(text.slice(find[0].length), /^(?:document|documents|file|record)$/);
      if (subject.length > 0) return { type: "find", subject };
    }
    return null;
  }

  return { parseQuestion };
});
