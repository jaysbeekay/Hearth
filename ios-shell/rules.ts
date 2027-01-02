// The rules the phone app shares with the server (ADR 0010).
// `npm run build:shell-rules` bundles them into www/rules.js as the global
// `HearthRules`. To share another rule, export it here, run the command and
// delete the copy in www/app.js.

// The Due policy and Cost review
export {
  addDays,
  calendarDayOf,
  costReviewApplies,
  daysBetween,
  dueEntries,
  formatDueDate,
  householdDay,
  isDue,
  MAX_COST_REVIEW_MONTHS,
  shortMonthName,
} from "@/lib/duePolicy";

// Currencies and amounts
export {
  amountStep,
  capAmount,
  CURRENCY_NAMES,
  OTHER_CURRENCIES,
  POPULAR_CURRENCIES,
  suggestedCurrency,
} from "@/lib/currencies";
export { BILLING_LABELS, formatCostPerPeriod, formatCurrency, moneyInputValue } from "@/lib/money";

// Spending and yearly cost
export { CATEGORY_LABELS } from "@/lib/contractCategories";
export { yearlyCostText } from "@/lib/money";
export { buildCategoryBreakdown, monthlySpend } from "@/lib/spend";

// Terms and renewal dates
export { formatTermCostChange, nextTermDates, pickTermDocument, renewalRefusal, termCostChange } from "@/lib/contractTerms";

// Warranty lengths
export { MAX_WARRANTY_MONTHS, warrantyEndFromLength, warrantyMonths } from "@/lib/warrantyLength";

// Covers, and a Property's current Tenancy
export { vehicleCovers } from "@/lib/covers";
export { currentTenancy, tenancyDueRecord, vehicleDueRecord } from "@/lib/dueRecords";

// Needs attention
export { attentionGroups } from "@/lib/needsAttention";

// Missing key details
export {
  contractMissingParts,
  inventoryMissingParts,
  itemMissingParts,
  productMissingParts,
  vehicleMissingParts,
} from "@/lib/recordFilters";

// One Item from a Warranty and its Inventory items
export { mergeItemSources } from "@/lib/items/mergeSources";

// Reading details from a scanned document, by the names of the form fields they fill
export { guessContractCategory } from "@/lib/contractCategoryGuess";
export { heuristicExtract as contractFieldsFromText } from "@/lib/documents/contractHeuristics";
export { heuristicExtract as productFieldsFromText } from "@/lib/documents/invoiceHeuristics";

// The Reminder plan
export {
  reminderEntries,
  reminderPlan,
  reminderThresholds,
  upcomingReminderDays,
} from "@/lib/notifications/reminderSchedule";

// Snooze
export { activeSnoozeUntil, MAX_SNOOZE_DAYS, SNOOZE_PRESETS, snoozeKey } from "@/lib/snooze";
