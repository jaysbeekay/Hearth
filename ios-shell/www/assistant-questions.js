// What a question to the standalone Assistant asks for.
//
// parseQuestion() turns the words into one of a few question types, or null
// when it isn't one, which the Assistant treats as a search. It never sees a
// record and never answers: app.js looks the answer up with the same rules the
// other screens use.
//
//   { type: "due", from, to, ended, ends, upcoming, records, field, word, subject }   dates in a range
//   { type: "due", state, records, field, word, subject }   state "due" (due soon or overdue) or "overdue"
//   { type: "date", from, to, field, word, past, ends, subject }   when something is, in a range if given; field null: any date
//   { type: "spending", group, period }        a weekly, monthly or yearly total; group null: all
//   { type: "cost", period, subject }          what one thing costs; period only when asked for
//   { type: "list", records, missing, active } records of a kind, or those missing a detail
//   { type: "find", subject }                  a record or Document
//
// `ended` asks for what has already ended (from null: any earlier day), and
// `upcoming` for everything dated, not only what ends. `records` keeps to one
// kind, `ends` means a Trip's end rather than its start, `word` is the word `field` was read from, and `active` leaves out what
// has lapsed. A time or a "not" this can't read makes the question a search:
// an answer to a different question is worse than none.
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
  const MONTHS = new Map(
    [["jan", "january"], ["feb", "february"], ["mar", "march"], ["apr", "april"], ["may"], ["jun", "june"], ["jul", "july"], ["aug", "august"], ["sep", "sept", "september"], ["oct", "october"], ["nov", "november"], ["dec", "december"]]
      .flatMap((names, month) => names.map((name) => [name, month])),
  );
  const WEEKDAYS = new Map(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((name, index) => [name, index]));
  const STEPS = new Map([["this", 0], ["next", 1], ["last", -1]]);
  const DAY_OFFSETS = new Map([["today", 0], ["tomorrow", 1], ["yesterday", -1]]);
  const UNITS = new Set(["week", "month", "year"]);
  const NUMBERS = new Map([["a", 1], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["twelve", 12]]);
  // Longest look ahead a question can ask for: ten years.
  const MAX_DAYS = 3660;

  // Words that carry no meaning of their own, in any question.
  const FILLER = new Set(
    ("a about all am an and any anything are at be been by can could coming did do does every everything for from get give going got had has have hearth " +
      "her his how i in is it its just list long many may me much my next no now of off on or our out please see show soon still tell that " +
      "the their them there these they thing things this time to under until up us was we were what whats when whens where wheres which who will with would you your").split(" "),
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
  const ENDING = /\b(?:due|overdue|expir(?:e|es|ed|ing|y|ies)|renew|renews|renewing|renewals?|end|ends|ended|ending|lapsed?|lapses|lapsing|runs? out|running out|finish(?:es|ed|ing)?|coming up|upcoming)\b/;
  const ENDING_WORD = /^(?:due|overdue|expir\w*|renew\w*|end|ends|ended|ending|laps\w*|runs?|running|finish\w*|coming|upcoming)$/;
  // Words that make it a question rather than part of a name, such as "Gym renewal".
  const ASKING = /\b(?:what|whats|which|whichs|is|are|any|anything|does|do|did|have|list|how|due|overdue|expires|expired|expiring|renews|renewals|ends|ending|upcoming)\b/;
  const ENDS = /\b(?:end|ends|ended|ending|finish|finishes|finished|finishing)\b/;
  const ENDED = /\b(?:expired|ended|lapsed|finished)\b/;
  const NEGATED = /\b(?:no|without|missing|lack|lacks|lacking|not|dont|doesnt|didnt|wont|isnt|arent|wasnt|havent|hasnt|cant|cannot|never|except|excluding|unless)\b/;
  const MONEY = /\b(?:spend|spending|spent|cost|costs|pay|paying|paid|price)\b/;

  // Left over once the range is read, these mean it wasn't all understood.
  const TIME_WORDS = new Set(
    "weekend weekends day days week weeks fortnight fortnights month months year years decade decades century quarter last past previous ago since after before between few couple later earlier yesterday today tomorrow tonight".split(" "),
  );

  function isTimeWord(word) {
    return TIME_WORDS.has(word) || WEEKDAYS.has(word) || (MONTHS.has(word) && word !== "may") || /^\d+(?:st|nd|rd|th)$/.test(word);
  }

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
    const length = unit === "week" ? 7 : unit === "fortnight" ? 14 : 1;
    return Math.min(count * length, MAX_DAYS);
  }

  function addMonths(year, month, day, count) {
    const last = new Date(utc(year, month + count + 1, 0)).getUTCDate();
    return utc(year, month + count, Math.min(day, last));
  }

  function clock(today) {
    const [year, month, day] = today.split("-").map(Number);
    return { year, month: month - 1, day, now: utc(year, month - 1, day) };
  }

  function onlyDay(ms) {
    return { from: dayOf(ms), to: dayOf(ms) };
  }

  // The week, month, year or weekend that is `step` away from today's. Weeks
  // start on Monday.
  function unitDays(unit, step, { year, month, now }) {
    if (unit === "month") return monthRange(year, month + step);
    if (unit === "year") return { from: `${year + step}-01-01`, to: `${year + step}-12-31` };
    const monday = now + (step * 7 - ((new Date(now).getUTCDay() + 6) % 7)) * DAY_MS;
    return { from: dayOf(monday + (unit === "weekend" ? 5 : 0) * DAY_MS), to: dayOf(monday + 6 * DAY_MS) };
  }

  function weekdayDays(weekday, step, { now }, ended) {
    const ahead = (weekday - new Date(now).getUTCDay() + 7) % 7;
    // "Next Friday" on a Friday isn't today, and a past one is the last to go by.
    return onlyDay(now + (ended ? ahead - 7 : ahead === 0 && step === 1 ? 7 : ahead) * DAY_MS);
  }

  // A month, or a day in one. With no year it is the next to come, or the last
  // to have begun when `ended`. `skipsNow` is for "next" and "last", which in
  // November mean another November. Null when there is no such day.
  function monthDays(named, dayNumber, givenYear, { year, month, now }, ended, skipsNow) {
    const inYear = (candidate) => {
      if (!dayNumber) return monthRange(candidate, named);
      const ms = utc(candidate, named, dayNumber);
      return new Date(ms).getUTCMonth() === named ? onlyDay(ms) : null;
    };
    if (givenYear) return inYear(givenYear);
    if (named === month && skipsNow) return inYear(year + (ended ? -1 : 1));
    const thisYear = inYear(year);
    if (ended) return thisYear && thisYear.from <= dayOf(now) ? thisYear : inYear(year - 1);
    return thisYear && thisYear.to >= dayOf(now) ? thisYear : inYear(year + 1);
  }

  // The days named from words[start], as { size, days }: "10 June", "next
  // week", "the end of the year". `loose` is a word that needs "in" or the like
  // before it to be a time: "may" and a year. `dated` has its year given, and
  // `turn` finds the same days some years, or weeks for a weekday, away.
  function periodAt(words, start, now, ended) {
    const word = (index) => words.at(index) ?? "";
    const dayNumber = (index) => (/^\d{1,2}(?:st|nd|rd|th)?$/.test(word(index)) ? parseInt(word(index), 10) : 0);
    const yearNumber = (index) => (/^2[01]\d\d$/.test(word(index)) ? Number(word(index)) : 0);
    const give = (end, days, more) => ({ size: end - start, days, ...more });
    const month = (at, end, day, step) => {
      const year = yearNumber(end);
      const named = MONTHS.get(word(at));
      const days = monthDays(named, day, year, now, step === -1 || (ended && step !== 1), step === 1 || step === -1);
      const turn = year || step !== undefined || !days ? null : (years) => monthDays(named, day, Number(days.from.slice(0, 4)) + years, now);
      return give(end + (year ? 1 : 0), days, { loose: word(at) === "may" && !year && !day && at === start, dated: year > 0, turn });
    };

    let at = word(start) === "the" ? start + 1 : start;
    if (word(at) === "end" && word(at + 1) === "of") {
      at += word(at + 2) === "the" ? 3 : 2;
      const inner = UNITS.has(word(at)) ? give(at + 1, unitDays(word(at), 0, now)) : periodAt(words, at, now, ended);
      return inner && { ...inner, size: UNITS.has(word(at)) ? inner.size : inner.size + at - start, loose: false, endOf: true };
    }
    if (dayNumber(at)) {
      const named = word(at + 1) === "of" ? at + 2 : at + 1;
      return MONTHS.has(word(named)) ? month(named, named + 1, dayNumber(at)) : null;
    }
    const step = STEPS.get(word(at));
    if (step !== undefined) at += 1;
    // What has ended can't have done so next Friday.
    if (WEEKDAYS.has(word(at)) && ended && step === 1) return give(at + 1, null);
    if (WEEKDAYS.has(word(at))) {
      const days = step === -1 ? weekdayDays(WEEKDAYS.get(word(at)), 0, now, true) : weekdayDays(WEEKDAYS.get(word(at)), step, now, ended);
      return give(at + 1, days, { weekly: true, turn: step === undefined ? (weeks) => onlyDay(Date.parse(days.from) + weeks * 7 * DAY_MS) : null });
    }
    if (word(at) === "weekend") return give(at + 1, unitDays("weekend", step ?? 0, now));
    if (step !== undefined && UNITS.has(word(at))) return give(at + 1, unitDays(word(at), step, now));
    if (MONTHS.has(word(at))) return dayNumber(at + 1) ? month(at, at + 2, dayNumber(at + 1)) : month(at, at + 1, 0, step);
    if (at !== start) return null;
    if (yearNumber(at)) return give(at + 1, { from: `${word(at)}-01-01`, to: `${word(at)}-12-31` }, { loose: true });
    const offset = DAY_OFFSETS.get(word(at));
    return offset === undefined ? null : give(at + 1, onlyDay(now.now + offset * DAY_MS));
  }

  // "In the next 90 days", "within two weeks", "the last month or so".
  function countedRange(text, today) {
    const match = text.match(/\b(next|coming|in|within|last|past) (\d{1,4}|a|one|two|three|four|five|six|twelve) (day|week|fortnight|month|year)s?\b/);
    if (!match) return null;
    const { year, month, day, now } = clock(today);
    const back = match[1] === "last" || match[1] === "past" ? -1 : 1;
    const count = NUMBERS.get(match[2]) ?? Number(match[2]);
    const months = match[3] === "month" ? 1 : match[3] === "year" ? 12 : 0;
    const limit = now + back * MAX_DAYS * DAY_MS;
    const other = months > 0 ? addMonths(year, month, day, back * Math.min(count, 120) * months) : now + back * daysAhead(count, match[3]) * DAY_MS;
    const end = dayOf(back > 0 ? Math.min(other, limit) : Math.max(other, limit));
    return { range: back > 0 ? { from: today, to: end } : { from: end, to: today }, rest: text.replace(match[0], " ") };
  }

  // The days between two periods, each read on its own as the next to come. A
  // year given for one is for both, and "from 1 November to 30 November" can
  // have begun. Null when they are the wrong way round.
  function daysBetween(first, last, ended) {
    let from = first.days;
    let to = last.days;
    const yearOf = (days) => Number(days.from.slice(0, 4));
    if (last.dated && first.turn && !first.weekly) {
      const sameYear = first.turn(yearOf(to) - yearOf(from));
      from = sameYear && sameYear.from <= to.to ? sameYear : first.turn(yearOf(to) - yearOf(from) - 1);
    } else if (first.dated && last.turn && !last.weekly) {
      const sameYear = last.turn(yearOf(from) - yearOf(to));
      to = sameYear && sameYear.to >= from.from ? sameYear : last.turn(yearOf(from) - yearOf(to) + 1);
    } else if (to.to < from.from) {
      if (first.turn && !(ended && last.turn)) from = first.turn(-1);
      else if (last.turn) to = last.turn(1);
    }
    return from && to && from.from <= to.to ? { from: from.from, to: to.to } : null;
  }

  // The days a question is about, and the question without those words.
  function readRange(text, today, ended) {
    const counted = countedRange(text, today);
    if (counted) return counted;
    const now = clock(today);
    const words = text.split(/\s+/).filter(Boolean);
    // "From 1 to 28 February" is "from 1 February to 28 February".
    const from = words.findIndex((word, at) => /^(?:from|between)$/.test(word) && /^(?:to|and|until)$/.test(words[at + 2] ?? ""));
    const named = words.at(from + 4) === "of" ? words[from + 5] : words[from + 4];
    if (from >= 0 && MONTHS.has(named) && /^\d/.test(words[from + 1]) && parseInt(words[from + 1], 10) <= parseInt(words[from + 3], 10)) {
      return readRange([...words.slice(0, from + 2), named, ...words.slice(from + 2)].join(" "), today, ended);
    }
    const found = (start, end, range) => ({ range, rest: [...words.slice(0, start), ...words.slice(end)].join(" ") });

    for (let index = 0; index < words.length; index += 1) {
      const first = periodAt(words, index, now, ended);
      const before = words[index - 1] ?? "";
      const end = index + (first?.size ?? 0);
      if (!first) continue;
      // No such day, as with 31 February.
      if (!first.days) break;
      if (/^(?:between|from)$/.test(before) && /^(?:and|to|until)$/.test(words.at(end) ?? "")) {
        const last = periodAt(words, end + 1, now, ended);
        const between = last?.days ? daysBetween(first, last, ended) : null;
        return between ? found(index - 1, end + 1 + last.size, between) : { range: null, rest: text };
      }
      const led = /^(?:by|before|until|after|in|on|during|for)$/.test(before);
      // "Contracts ending 2027" names a year without an "in".
      if (first.loose && !led && !(words.at(index) !== "may" && ENDING_WORD.test(before))) continue;
      const start = led ? index - 1 : index;
      const { from, to } = first.days;
      if (before === "after") {
        const range = { from: dayOf(Date.parse(to) + DAY_MS), to: dayOf(now.now + MAX_DAYS * DAY_MS) };
        // Further ahead than a question can look.
        if (range.from > range.to) break;
        return found(start, end, range);
      }
      if (before === "before" || before === "by" || before === "until" || first.endOf) {
        const until = before === "before" ? dayOf(Date.parse(from) - DAY_MS) : to;
        // "Due before today" has no days ahead to look at.
        if (!ended && until < today) break;
        return found(start, end, { from: ended ? null : today, to: until });
      }
      return found(start, end, { from, to });
    }
    return { range: null, rest: text };
  }

  // The words left once filler and the question's own words are gone.
  function subjectWords(text, ...drop) {
    return text.split(" ").filter((word) => word && !FILLER.has(word) && !drop.some((pattern) => pattern.test(word)));
  }

  function spendingQuestion(text, today) {
    // "Which contracts are paid yearly" asks for a list, and "have I paid this year" for payments.
    if (/\bwhich\b|\bhave (?:i|we) (?:paid|spent)\b.*\bthis\b/.test(text)) return null;
    // Hearth keeps what things cost, not what was paid on a day or what is owed.
    if (/\b(?:due|overdue|last|past|previous|ago|since|yesterday|so far|worth|value|owe|earn|save|saved|daily|days?|fortnights?|fortnightly)\b/.test(text)) return null;
    if (readRange(text.replace(/\b(?:this|next) (?:week|month|year)\b/, " "), today).range) return null;
    // Nor does it know what someone has or is paid: "how much money do I have", "how much rent do I get".
    if (/\b(?:get|gets|got|getting|make|receive|received|income)\b|\b(?:do|did|will|would) (?:i|we) have\b(?! to\b)/.test(text)) return null;
    if (/\bhow much money\b/.test(text) && !MONEY.test(text)) return null;
    const period = /\b(?:year|yearly|annual|annually)\b/.test(text) ? "year" : /\b(?:week|weekly)\b/.test(text) ? "week" : "month";
    const group = SPENDING_GROUPS.find(([pattern]) => pattern.test(text));
    // A total is of one group, so two are a question this can't read.
    if (group && /\b(?:and|or|plus)\b/.test(text) && SPENDING_GROUPS.some(([pattern]) => pattern.test(text.replace(group[0], " ")))) return null;
    const words = [MONEY, /^(?:week|weekly|month|monthly|year|yearly|annual|annually|per|each|total|altogether|contracts?|bills?|average|money)$/];
    if (subjectWords(group ? text.replace(group[0], " ") : text, ...words).length === 0) return { type: "spending", group: group ? group[1] : null, period };
    // Nor does it compare them: "which costs the most".
    if (/\b(?:most|least|more|less|highest|lowest|cheapest|over|under|above|below)\b/.test(text)) return null;
    const named = period !== "month" || /\b(?:month|monthly)\b/.test(text);
    return { type: "cost", ...(named ? { period } : {}), subject: subjectWords(text, ...words) };
  }

  const MISSING = /\b(?:no|without|missing|have|need|needs) (?:(?:a|an|any|the|their) )?(end date|end dates|document|documents|file|files|paperwork)\b/;
  const ACTIVE = /^(?:active|current|valid|covered)$/;

  function listQuestion(text) {
    // "What is still under warranty?" asks for the Warranties that haven't lapsed.
    if (/\b(?:under|in) warranty\b/.test(text) && subjectWords(text, ACTIVE, /^(?:warranty|items?|products?|stuff)$/).length === 0) {
      return { type: "list", records: "warranties", missing: null, active: true };
    }
    const kind = RECORD_KINDS.find(([pattern]) => pattern.test(text));
    if (!kind) return null;
    const lacking = text.match(MISSING);
    // "Contracts that have documents" isn't asking for those without.
    const denied = /\b(?:do not|does not|dont|doesnt) have\b/;
    const missing = lacking && (!lacking[0].startsWith("have") || denied.test(text)) ? lacking : null;
    const rest = (missing ? text.replace(missing[0], " ").replace(/\b(?:do not|does not|dont|doesnt)\b/, " ") : text).replace(kind[0], " ");
    if (NEGATED.test(rest) || ENDING.test(rest) || subjectWords(rest, ACTIVE, /^(?:count|number|own|track|tracked)$/).length > 0) return null;
    if (!missing && !/\b(?:how many|list|show|which|what)\b/.test(text)) return null;
    return {
      type: "list",
      records: kind[1],
      missing: !missing ? null : missing[1].startsWith("end") ? "endDate" : "documents",
      ...(rest.split(" ").some((word) => ACTIVE.test(word)) ? { active: true } : {}),
    };
  }

  function kindOf(text) {
    return RECORD_KINDS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  }

  function dueQuestion(text, rest, range, ended, today) {
    const kinds = [...new Set(rest.split(" ").map((word) => kindOf(word)).filter(Boolean))];
    // "Contracts and warranties" is two questions; "vehicle contracts" is one kind about another.
    if (kinds.length > 1 && /\b(?:and|or)\b/.test(rest)) return null;
    const kind = RECORD_KINDS.map(([, name]) => name).find((name) => kinds.includes(name));
    const named = dateField(rest);
    const field = named && kindOf(named.word) !== kind ? named : null;
    const subject = subjectWords(rest, ENDING_WORD, /^(?:out|dates?|deadlines?|need|needs|left|covered|must|should)$/, ...(field ? [field.pattern] : [])).filter((word) => !kind || kindOf(word) !== kind);
    // Numbers left beside a date, or alone, are part of a time this didn't read.
    const numbers = subject.filter((word) => /^\d+$/.test(word)).length;
    if (numbers > 0 && (range || numbers === subject.length)) return null;
    // "What ends first" asks for one of them, and isn't about a thing called "first".
    if (subject.length > 0 && subject.every((word) => /^(?:first|last|earliest|latest|soonest)$/.test(word))) return null;
    if (subject.length > 0 && !range && !ASKING.test(text) && !(field && text.startsWith("show "))) return null;
    const upcoming = kind === "trips" || /\b(?:due|coming|upcoming)\b/.test(text);
    const about = { ...(upcoming ? { upcoming } : {}), ...(kind === "trips" && ENDS.test(text) ? { ends: true } : {}), ...(kind ? { records: kind } : {}), ...(field ? { field: field.name, word: field.word } : {}), subject };
    if (ended) {
      const yesterday = dayOf(Date.parse(today) - DAY_MS);
      const from = range ? range.from : null;
      if (from && from > today) return null;
      const to = range && range.to < yesterday ? range.to : yesterday;
      // Nothing has ended yet on a day that isn't over: "what expired today".
      if (from && from > to) return null;
      return { type: "due", from, to, ended: true, ...about };
    }
    // Overdue is a state of now, which a range can't narrow.
    if (range && /\boverdue\b/.test(text)) return null;
    if (range) return { type: "due", ...range, ...about };
    if (kind === "trips") return { type: "due", from: today, to: dayOf(Date.parse(today) + MAX_DAYS * DAY_MS), ...about };
    delete about.upcoming;
    return { type: "due", state: /\boverdue\b/.test(text) ? "overdue" : "due", ...about };
  }

  function dateField(text) {
    for (const word of text.split(" ")) {
      const field = DATE_FIELDS.find(([pattern]) => pattern.test(word));
      if (field) return { pattern: field[0], name: field[1], word };
    }
    return null;
  }

  function parseQuestion(question, today) {
    const typed = String(question ?? "").toLowerCase();
    // 3/4 is a different day in different countries.
    if (/\b\d{1,2}\/\d{1,2}\b/.test(typed) && ENDING.test(typed)) return null;
    const names = [...MONTHS.keys()].filter((name) => name.length === 3);
    const text = typed
      .replace(/\b(2[01]\d\d)-(0[1-9]|1[0-2])-(\d\d)\b/g, (_, year, month, day) => `${day} ${names.at(Number(month) - 1)} ${year}`)
      .replace(/['’]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (!text) return null;
    // "What is my next trip" is answered with its date.
    if (/^(?:whats|what is|which is) (?:my |our |the )?next (?:trip|flight|holiday|service)\b/.test(text)) return parseQuestion(text.replace(/^(?:whats|what is|which is)/, "when is"), today);

    // "Price list" and "Pay TV" are names.
    const aboutMoney = MONEY.test(text) && /\b(?:spend|spending|spent|cost of|total|what|whats|which|do|does|did|is|are)\b/.test(text);
    if (aboutMoney || /\bhow much\b/.test(text)) return NEGATED.test(text) ? null : spendingQuestion(text, today);

    const list = listQuestion(text);
    if (list) return list;
    if (NEGATED.test(text)) return null;

    // How long something has gone on for, or a trip takes, isn't a date.
    if (/\bhow long (?:have|has|did|was|were)\b|\bhow long (?:is|are) .*\b(?:trips?|flights?|holidays?)\b/.test(text)) return null;

    const ended = (ENDED.test(text) && !/\bwill\b/.test(text)) || /\b(?:last|past|yesterday|was|were|did)\b/.test(text);
    if (/\bwhens?\b|\bhow (?:long|many (?:days|weeks|months))\b/.test(text) || /\bstill (?:under|in|covered|have)\b/.test(text)) {
      const asked = text.replace(/\bhow many (?:days|weeks|months)\b/, " ").replace(/\bfly(?:ing)?\b/, "flight");
      // Hearth has no answer for a start date, but can show the record it is on.
      const started = /^(?:buy|bought|purchased?|get|got|start|starts|started|begin|begins|began|sign|signed)$/;
      if (/\bwhen\b/.test(text) && asked.split(" ").some((word) => started.test(word))) {
        const subject = subjectWords(asked, started);
        return subject.length > 0 && !subject.some(isTimeWord) ? { type: "find", subject } : null;
      }
      const { range, rest } = readRange(asked, today, ended);
      const field = dateField(rest);
      const subject = subjectWords(rest, ENDING_WORD, /^(?:date|deadlines?|left|covered|need|needs|must|should)$/, ...(field ? [field.pattern] : []));
      if (subject.some(isTimeWord) || (range && subject.some((word) => /^\d+$/.test(word)))) return null;
      // "When does anything end in March" names nothing, so it is a list of dates.
      if (range && !field && subject.length === 0) return dueQuestion(text, rest, range, ended, today);
      if (/\bwhens?\b|\bhow (?:long|many)\b/.test(text) ? subject.length > 0 || field : field) {
        return { type: "date", ...range, field: field ? field.name : null, ...(field ? { word: field.word } : {}), ...(ended ? { past: true } : {}), ...(ENDS.test(text) ? { ends: true } : {}), subject };
      }
    }

    const find = text.match(/^(?:where(?:s| is| are)?|find|show|open|look for|search for|do (?:i|we) have)\b/);
    // One word is a search, unless it is the word for this.
    if (/\b(?:renew|renews|renewing)\b.*\b(?:automatically|manually)\b/.test(text)) return null;
    if ((ENDING.test(text) && text.includes(" ")) || text === "due" || text === "overdue") {
      const { range, rest } = readRange(text, today, ended);
      if (rest.split(" ").some(isTimeWord)) return null;
      // "Find" and "where is" aren't words to match, nor what makes it a date question.
      const command = find && find[0] !== "show" ? find[0] : "";
      const due = dueQuestion(text.slice(command.length), rest.replace(command, " "), range, ended, today);
      // "Find the Gym renewal form" names a record; a date or a list of kinds doesn't.
      if (due || !find || range || /\b(?:and|or)\b|\d/.test(rest)) return due;
    }

    if (find) {
      const subject = subjectWords(text.slice(find[0].length), /^(?:document|documents|file|record)$/);
      // "Where am I going in June" isn't a name, as "find the June invoice" is.
      if (subject.length > 0 && !(/^(?:where|do)/.test(find[0]) && subject.some(isTimeWord))) return { type: "find", subject };
    }
    return null;
  }

  return { parseQuestion };
});
