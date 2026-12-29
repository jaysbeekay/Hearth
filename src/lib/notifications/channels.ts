import { prisma } from "@/lib/prisma";
import { isSmtpConfigured, isNtfyConfigured } from "@/lib/appSettings";
import { getEnabledWebhookEndpoints } from "@/lib/notifications/webhook";
import type { ReminderChannel } from "@/lib/notifications/reminderSchedule";

export interface ActiveChannels {
  /** SMTP is configured, whether or not anyone gets reminder emails. */
  smtp: boolean;
  /** SMTP is configured AND at least one member gets reminder emails. */
  email: boolean;
  ntfy: boolean;
  webhook: boolean;
  /** #375 — at least one device has Web Push turned on. */
  push: boolean;
  /** Members who get reminder emails; empty unless SMTP is configured. */
  emailRecipients: { email: string; dateFormat: string | null }[];
}

/**
 * The Reminder channels that will actually deliver on a check. The scheduler
 * sends on these and the health cards report them, so a card can't say a
 * Reminder goes "on the next check" through a channel the scheduler skips.
 * Email counts only when SMTP is configured and someone has reminder emails
 * turned on.
 */
export async function activeChannels(): Promise<ActiveChannels> {
  const [smtp, ntfy, webhookEndpoints, pushDevices] = await Promise.all([
    isSmtpConfigured(),
    isNtfyConfigured(),
    getEnabledWebhookEndpoints(),
    prisma.pushSubscription.count(),
  ]);
  const emailRecipients = smtp
    ? await prisma.user.findMany({ where: { emailReminders: true }, select: { email: true, dateFormat: true } })
    : [];
  return {
    smtp,
    email: emailRecipients.length > 0,
    ntfy,
    webhook: webhookEndpoints.length > 0,
    push: pushDevices > 0,
    emailRecipients,
  };
}

type ChannelFlags = Pick<ActiveChannels, "email" | "ntfy" | "webhook" | "push">;

/**
 * Where one member stands (#800):
 * - `on`: at least one channel reaches them.
 * - `off`: none does, and they turned their own reminder emails off. That's a
 *   choice, so they aren't warned.
 * - `others-only`: none does, though they left emails on, and another member
 *   gets Reminders.
 * - `not-set-up`: nobody gets any. An admin sees this even with their own
 *   emails off when nothing at all is set up, because that's theirs to fix.
 */
export type MemberReminderState = "on" | "off" | "others-only" | "not-set-up";

/**
 * #800 — the active channels that reach one member, and what that makes them.
 * ntfy and webhooks are the household's, so they count for everyone. Push goes
 * to its owner's devices and email to members with reminder emails on, so each
 * counts only for that member.
 */
export function memberReminders(
  active: ChannelFlags & { smtp: boolean },
  member: { emailReminders: boolean; pushDevices: number; isAdmin: boolean } | null,
): { channels: ChannelFlags; state: MemberReminderState } {
  const channels = {
    email: active.email && member?.emailReminders === true,
    ntfy: active.ntfy,
    webhook: active.webhook,
    push: active.push && member != null && member.pushDevices > 0,
  };
  if (channelList(channels).length > 0) return { channels, state: "on" };
  const someoneReached = channelList(active).length > 0;
  const nothingSetUp = !active.smtp && !someoneReached;
  if (member?.emailReminders === false && !(member.isAdmin && nothingSetUp)) return { channels, state: "off" };
  return { channels, state: someoneReached ? "others-only" : "not-set-up" };
}

/** memberReminders for a member by id. With no `userId`, only the household's own channels count. */
export async function memberReach(active: ActiveChannels, userId: string | undefined) {
  const user = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        select: { emailReminders: true, role: true, _count: { select: { pushSubscriptions: true } } },
      })
    : null;
  return memberReminders(
    active,
    user && {
      emailReminders: user.emailReminders,
      pushDevices: user._count.pushSubscriptions,
      isAdmin: user.role === "ADMIN",
    },
  );
}

/** The active channels as the Reminder schedule names them. */
export function channelList(channels: ChannelFlags): ReminderChannel[] {
  return [
    ...(channels.email ? (["EMAIL"] as const) : []),
    ...(channels.ntfy ? (["NTFY"] as const) : []),
    ...(channels.webhook ? (["WEBHOOK"] as const) : []),
    ...(channels.push ? (["PUSH"] as const) : []),
  ];
}
