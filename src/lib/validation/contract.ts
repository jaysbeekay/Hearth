import { z } from "zod";
import { calendarDayOf } from "@/lib/duePolicy";
import { capAmounts } from "@/lib/validation/amounts";
import { reminderDaysBeforeField } from "@/lib/validation/reminderThresholds";

export const CONTRACT_CATEGORIES = [
  "RENTAL",
  "CAR_INSURANCE",
  "REGISTRATION",
  "HOME_INSURANCE",
  "STRATA_INSURANCE",
  "HEALTH_INSURANCE",
  "LIFE_INSURANCE",
  "UTILITY",
  "TELECOM",
  "SUBSCRIPTION",
  "LOAN",
  "WARRANTY",
  "OTHER",
] as const;

export const RENEWAL_TYPES = ["AUTO_RENEW", "MANUAL_RENEWAL", "FIXED_TERM"] as const;

export const BILLING_FREQUENCIES = [
  "WEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "ANNUALLY",
  "ONE_OFF",
] as const;

export const CONTRACT_STATUSES = ["ACTIVE", "CANCELLED"] as const;

const emptyToUndefined = (val: unknown) =>
  val == null || (typeof val === "string" && val.trim() === "") ? undefined : val;

// The unrefined object, for callers that need .partial()/.pick(): Zod 4
// refuses those on a schema with a .refine. Use contractSchema for a full
// record and contractPatchSchema for a partial update.
export const contractBaseSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  // #361 — no default: the form starts on "Choose a category".
  category: z.enum(CONTRACT_CATEGORIES, { message: "Choose a category" }),
  provider: z.string().trim().min(1, "Provider/company is required").max(200),
  contractNumber: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  startDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  endDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  renewalType: z.enum(RENEWAL_TYPES),
  noticePeriodDays: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).max(3650).optional(),
  ),
  cost: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  currency: z.string().trim().min(1).max(10).default("AUD"),
  billingFrequency: z.preprocess(
    emptyToUndefined,
    z.enum(BILLING_FREQUENCIES).optional(),
  ),
  status: z.enum(CONTRACT_STATUSES).default("ACTIVE"),
  contactName: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  contactPhone: z.preprocess(emptyToUndefined, z.string().trim().max(50).optional()),
  contactEmail: z.preprocess(
    emptyToUndefined,
    z.string().trim().email().max(200).optional(),
  ),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(5000).optional()),
  reminderDaysBefore: reminderDaysBeforeField,
  isTaxDeductible: z.boolean().default(false),
  propertyId: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  vehicleId: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
});

const contractDatesInOrder = (data: { startDate?: Date; endDate?: Date }) =>
  !data.startDate || !data.endDate || data.endDate >= data.startDate;
const contractDateOrderIssue = { message: "End date can't be before the start date.", path: ["endDate"] };

export const contractSchema = contractBaseSchema
  .overwrite(capAmounts("cost"))
  .refine(contractDatesInOrder, contractDateOrderIssue);

// A partial update (the Assistant's, #420). Note .partial() still fills
// .default()s for absent keys, so parse with parseNamedPatch()
// (src/lib/validation/namedPatch.ts) rather than calling this directly, or a
// cost-only change resets status and tax-deductible.
// The date check here only sees a pair sent together; the update command
// checks a single date against the saved one.
export const contractPatchSchema = contractBaseSchema.partial().refine(contractDatesInOrder, contractDateOrderIssue);

export type ContractInput = z.infer<typeof contractSchema>;

// #353 — the Renew form: the next Term's dates and cost. The end date is the
// point of renewing, so it's required; a blank start date or cost clears it.
// Currency, billing frequency and everything else carry over unchanged.
export const contractRenewalSchema = z
  .object({
    startDate: contractBaseSchema.shape.startDate,
    endDate: z.preprocess(emptyToUndefined, z.coerce.date({ error: "Enter the new end date." })),
    cost: contractBaseSchema.shape.cost,
  })
  .refine(contractDatesInOrder, contractDateOrderIssue);

export type ContractRenewalInput = z.infer<typeof contractRenewalSchema>;

// #243 — a Contract's last Cost review before a Still needed answer, handed
// back by the toast's Undo: a real calendar day (or none) and who reviewed.
export const costReviewBeforeSchema = z.object({
  at: z
    .string()
    .refine((day) => calendarDayOf(day) === day)
    .nullable(),
  byId: z.string().min(1).nullable(),
});
