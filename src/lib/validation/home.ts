import { z } from "zod";
import { capAmounts } from "@/lib/validation/amounts";
import { reminderDaysBeforeField } from "@/lib/validation/reminderThresholds";

export const HOME_ITEM_TYPES = ["MAINTENANCE", "IMPROVEMENT", "REPAIR", "OTHER"] as const;

export const OCCUPANCY_STATUSES = ["OWNER_OCCUPIED", "RENTED", "VACANT", "OTHER"] as const;

const emptyToUndefined = (val: unknown) =>
  val == null || (typeof val === "string" && val.trim() === "") ? undefined : val;

export const propertySchema = z.object({
  label: z.string().trim().min(1, "Label is required").max(200),
  street: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  suburb: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  state: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  postcode: z.preprocess(emptyToUndefined, z.string().trim().max(20).optional()),
  country: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  lat: z
    .preprocess(emptyToUndefined, z.coerce.number().min(-90).max(90).optional())
    .transform((v) => v ?? null),
  lng: z
    .preprocess(emptyToUndefined, z.coerce.number().min(-180).max(180).optional())
    .transform((v) => v ?? null),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(5000).optional()),
  occupancyStatus: z.enum(OCCUPANCY_STATUSES).default("OWNER_OCCUPIED"),
});

export type PropertyInput = z.infer<typeof propertySchema>;

export const homeItemSchema = z.object({
  type: z.enum(HOME_ITEM_TYPES),
  title: z.string().trim().min(1, "Title is required").max(200),
  provider: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  date: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  cost: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  currency: z.string().trim().min(1).max(10).default("AUD"),
  isTaxDeductible: z.boolean().default(false),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(5000).optional()),
}).overwrite(capAmounts("cost"));

export type HomeItemInput = z.infer<typeof homeItemSchema>;

export const rentalAgreementSchema = z.object({
  tenantName: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  weeklyRent: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0, "Weekly rent must be positive"),
  ),
  managementFeePercent: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0).max(100).optional(),
  ),
  leaseStart: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  leaseEnd: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  bondAmount: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  currency: z.string().trim().min(1).max(10).default("AUD"),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(5000).optional()),
  // #388 — blank means the household default.
  reminderDaysBefore: reminderDaysBeforeField,
}).overwrite(capAmounts("weeklyRent", "bondAmount"));

export type RentalAgreementInput = z.infer<typeof rentalAgreementSchema>;

export const rentalStatementSchema = z.object({
  periodStart: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  periodEnd: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  statementDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  grossRent: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  managementFee: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  otherDeductions: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  netAmount: z.preprocess(emptyToUndefined, z.coerce.number().optional()),
  currency: z.string().trim().min(1).max(10).default("AUD"),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(5000).optional()),
}).overwrite(capAmounts("grossRent", "managementFee", "otherDeductions", "netAmount"));

export type RentalStatementInput = z.infer<typeof rentalStatementSchema>;
