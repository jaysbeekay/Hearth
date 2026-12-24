import { formatDate } from "@/lib/utils";
import { describeThresholds } from "@/lib/notifications/thresholds";
import type { ReminderHealth } from "@/lib/notifications/health";

const CHANNEL_LABELS = new Map([
  ["EMAIL", "email"],
  ["NTFY", "ntfy app"],
  ["WEBHOOK", "webhook"],
  ["PUSH", "push"],
]);

export const channelLabel = (channel: string) => CHANNEL_LABELS.get(channel) ?? channel;

/** "Email + ntfy app", or "None configured". */
export function channelSummary(channels: ReminderHealth["channels"]): string {
  const active = [channels.email && "Email", channels.ntfy && "ntfy app", channels.webhook && "Webhook", channels.push && "Push"].filter(Boolean);
  return active.length > 0 ? active.join(" + ") : "None configured";
}

/** Where every "can't be delivered" message sends people (#809): any member can turn on push there. */
export const TURN_ON_REMINDERS = { href: "/reminders", label: "Turn on reminders" } as const;

/** For a member whose only Reminders are this phone's own, which the server can't see (#800). */
export const ONLY_THIS_PHONE = "You get reminders only on this phone";

/** #898 — what to do when the phone's Settings have notifications off (also in ios-shell/www/app.js). */
export const NOTIFICATIONS_OFF = "Notifications are off for Hearth. Turn them on in the phone's Settings.";

export type ReminderTone = "neutral" | "warning" | "danger";

/**
 * #360 — a record's Reminders card in one sentence: when the next Reminder goes
 * out, how, and on which thresholds; or why it won't. The household's
 * missing delivery set-up is said once by the card, not here.
 * `addNoticePeriod`: the text asks for one, so the card can link to it.
 */
export function reminderSummary(
  health: ReminderHealth,
  dateFormat?: string | null,
): { tone: ReminderTone; text: string; addNoticePeriod?: true } {
  if (health.onHold) return { tone: "warning", text: "Reminders are on hold until this record is reviewed." };
  if (health.snoozedUntil) {
    return { tone: "neutral", text: `Snoozed: reminders resume on ${formatDate(health.snoozedUntil, dateFormat)}.` };
  }
  if (health.lastFailure) {
    const error = health.lastFailure.error ? ` — ${health.lastFailure.error}` : "";
    return { tone: "danger", text: `The last reminder failed via ${channelLabel(health.lastFailure.channel)}${error}.` };
  }
  // #806 — nothing to be reminded of, and why.
  switch (health.noReminder?.kind) {
    case "no-notice-period":
      return {
        tone: "warning",
        text: "No reminders: this contract renews automatically and has no notice period.",
        addNoticePeriod: true,
      };
    case "notice-deadline-passed":
      return {
        tone: "neutral",
        text: `The notice deadline has passed. This contract renews on ${formatDate(health.noReminder.renewsOn, dateFormat)}.`,
      };
    case "date-passed":
      return { tone: "neutral", text: "This date has passed." };
  }
  // #516 review — these three aren't "all sent", so each says what it is.
  if (health.thresholds.length === 0) {
    return { tone: "warning", text: "No reminder thresholds are set, so no reminders will be sent." };
  }
  if (!health.enabled) return { tone: "neutral", text: "No reminder is scheduled for this date." };

  const when =
    health.nextReminder?.kind === "next-check"
      ? "Next reminder on the next check"
      : health.nextReminder
        ? `Next reminder ${formatDate(health.nextReminder.date, dateFormat)}`
        : health.lastSent
          ? "All reminders for this date have been sent"
          : "No more reminders for this date";
  // Only the channels sending this one: one that has already sent at this
  // threshold, or is retrying, is on a different schedule (#516 review).
  const by =
    health.deliveryReady && health.nextReminder && health.nextReminder.by.length > 0
      ? ` by ${health.nextReminder.by.map(channelLabel).join(" + ")}`
      : "";
  return { tone: "neutral", text: `${when}${by} · ${describeThresholds(health.thresholds)} before` };
}
