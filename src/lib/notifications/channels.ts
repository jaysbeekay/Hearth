import { prisma } from "@/lib/prisma";
import { isSmtpConfigured, isNtfyConfigured } from "@/lib/appSettings";
import { getEnabledWebhookEndpoints } from "@/lib/notifications/webhook";
import type { ReminderChannel } from "@/lib/notifications/reminderSchedule";

export interface ActiveChannels {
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
    email: emailRecipients.length > 0,
    ntfy,
    webhook: webhookEndpoints.length > 0,
    push: pushDevices > 0,
    emailRecipients,
  };
}

/**
 * #800 — the active channels that reach one member. ntfy and webhooks are the
 * household's, so they count for everyone. Push goes to its owner's devices
 * and email to members with reminder emails on, so each counts only for that
 * member. `onlyOthers`: nothing reaches this one, but someone else is reached.
 * With no `userId`, only the household's own channels count.
 */
export async function memberReach(
  active: ActiveChannels,
  userId: string | undefined,
): Promise<{ channels: Pick<ActiveChannels, "email" | "ntfy" | "webhook" | "push">; onlyOthers?: true }> {
  const member =
    userId && (active.email || active.push)
      ? await prisma.user.findUnique({
          where: { id: userId },
          select: { emailReminders: true, _count: { select: { pushSubscriptions: true } } },
        })
      : null;
  const channels = {
    email: active.email && member?.emailReminders === true,
    ntfy: active.ntfy,
    webhook: active.webhook,
    push: active.push && member != null && member._count.pushSubscriptions > 0,
  };
  const onlyOthers = channelList(channels).length === 0 && channelList(active).length > 0;
  return { channels, ...(onlyOthers ? { onlyOthers } : {}) };
}

/** The active channels as the Reminder schedule names them. */
export function channelList(channels: Pick<ActiveChannels, "email" | "ntfy" | "webhook" | "push">): ReminderChannel[] {
  return [
    ...(channels.email ? (["EMAIL"] as const) : []),
    ...(channels.ntfy ? (["NTFY"] as const) : []),
    ...(channels.webhook ? (["WEBHOOK"] as const) : []),
    ...(channels.push ? (["PUSH"] as const) : []),
  ];
}
