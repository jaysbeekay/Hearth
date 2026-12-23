"use client";

import { useId, useState } from "react";
import { chipClass, inputClass } from "@/lib/ui";
import { parseThresholds } from "@/lib/notifications/thresholds";

type Preset = "default" | "week" | "day" | "custom";

// What each preset stores. "default" stores nothing of the record's own, so
// the household default applies (and follows it if an admin changes it).
const PRESET_VALUES = new Map<Exclude<Preset, "custom">, string>([
  ["default", ""],
  ["week", "7"],
  ["day", "1"],
]);

/** The preset a stored value reads as; anything else stays Custom, verbatim. */
export function presetFor(stored: string | null | undefined): Preset {
  const value = stored?.trim() ?? "";
  if (value === "") return "default";
  if (value === "7") return "week";
  if (value === "1") return "day";
  return "custom";
}

/**
 * Whether a record has thresholds of its own, not the household default.
 * A record created with the field blank stores the column default
 * ("30,14,7,1", the stock household default), while an edit saved blank
 * stores null. So a stored
 * value equal to the household default (in any order or spacing) reads as
 * the default rather than as Custom, and saving it from Default stores null
 * and keeps following the household setting (#361, #519 review).
 */
export function hasOwnThresholds(stored: string | null | undefined, householdDefault: string): boolean {
  if (presetFor(stored) === "default") return false;
  const days = (value: string) =>
    [...new Set(parseThresholds(value).filter(Number.isInteger))].sort((a, b) => b - a).join(",");
  return days(stored ?? "") !== days(householdDefault);
}

/** "30, 14, 7 and 1 days" / "1 day" — the thresholds a value resolves to, in words. */
export function describeThresholds(days: number[]): string {
  if (days.length === 0) return "no days";
  const sorted = [...days].sort((a, b) => b - a);
  const list =
    sorted.length === 1 ? `${sorted[0]}` : `${sorted.slice(0, -1).join(", ")} and ${sorted[sorted.length - 1]}`;
  return `${list} ${sorted.length === 1 && sorted[0] === 1 ? "day" : "days"}`;
}

function wholeDays(value: string): number[] {
  return value.trim() ? parseThresholds(value).filter(Number.isInteger) : [];
}

/** The hint under the presets: the effective thresholds and the due-soon window they set. */
export function thresholdsHint(value: string, householdDefault: string, before: string): string {
  // The scheduler's rule (reminderThresholds): the value's whole days, or the
  // household default's when it has none, so "1.5" reads as the default.
  const own = wholeDays(value);
  const days = own.length > 0 ? own : wholeDays(householdDefault);
  if (days.length === 0) return "No Reminders will be sent.";
  const windowDays = Math.max(...days);
  return `Reminders ${describeThresholds(days)} before ${before} · shows in Needs attention from ${windowDays} ${
    windowDays === 1 ? "day" : "days"
  } out.`;
}

/**
 * #360 — Reminder thresholds as presets instead of a free-text field whose
 * default was only a placeholder. "Custom…" reveals the comma-separated
 * field; the hint always says what will actually happen. Submits
 * `reminderDaysBefore` exactly as the old text input did, so stored values
 * round-trip unchanged.
 */
export function ReminderThresholdsField({
  defaultValue,
  householdDefault,
  before = "the date",
  srOnlyLegend = false,
}: {
  defaultValue: string | null | undefined;
  /** The household's default thresholds, which apply when a record has none of its own. */
  householdDefault: string;
  /** What the Reminders come before, for the hint ("the end date", "the lease end"). */
  before?: string;
  /** Inside a "Reminders" form section the visible title is the section's (#361). */
  srOnlyLegend?: boolean;
}) {
  const id = useId();
  const initialPreset = hasOwnThresholds(defaultValue, householdDefault) ? presetFor(defaultValue) : "default";
  const [preset, setPreset] = useState<Preset>(initialPreset);
  const [custom, setCustom] = useState(() => (initialPreset === "custom" ? (defaultValue ?? "") : ""));
  const value = preset === "custom" ? custom : (PRESET_VALUES.get(preset) ?? "");
  const defaultDays = wholeDays(householdDefault);
  const defaultLabel = `Default (${defaultDays.length > 0 ? `${describeThresholds(defaultDays)} before` : "no Reminders"})`;

  const options: { preset: Preset; label: string }[] = [
    { preset: "default", label: defaultLabel },
    { preset: "week", label: "1 week before" },
    { preset: "day", label: "1 day before" },
    { preset: "custom", label: "Custom…" },
  ];

  return (
    <fieldset className="space-y-2">
      <legend className={srOnlyLegend ? "sr-only" : "mb-1 text-sm font-medium"}>Reminders</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const checked = preset === option.preset;
          return (
            <label key={option.preset} className={chipClass(checked, "cursor-pointer has-[:focus-visible]:ring-2")}>
              <input
                type="radio"
                name={`${id}-preset`}
                value={option.preset}
                checked={checked}
                onChange={() => { setPreset(option.preset); }}
                className="sr-only"
              />
              {option.label}
            </label>
          );
        })}
      </div>
      {preset === "custom" ? (
        <div>
          <label htmlFor="reminderDaysBefore" className="sr-only">
            Reminder thresholds (days before, comma-separated)
          </label>
          <input
            id="reminderDaysBefore"
            name="reminderDaysBefore"
            value={custom}
            onChange={(e) => { setCustom(e.target.value); }}
            placeholder="e.g. 60,30,7"
            inputMode="numeric"
            aria-describedby={`${id}-hint`}
            className={inputClass}
          />
        </div>
      ) : (
        <input type="hidden" id="reminderDaysBefore" name="reminderDaysBefore" value={value} />
      )}
      <p id={`${id}-hint`} className="text-xs text-muted">
        {thresholdsHint(value, householdDefault, before)}
        {preset === "custom" && " Days before, comma-separated."}
      </p>
    </fieldset>
  );
}
