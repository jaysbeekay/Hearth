import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BellRing, CalendarDays, HardDriveDownload, KeyRound, Lock, ShieldCheck, SlidersHorizontal, UserRound, UserX } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { env, isAppUrlConfigured, isEncryptionConfigured } from "@/lib/env";
import { isSmtpConfigured, isNtfyConfigured, getHouseholdTimeZone, getHouseholdCurrency } from "@/lib/appSettings";
import { followsHouseholdTimeZone } from "@/lib/timezones";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { DeleteAccountForm } from "@/components/DeleteAccountForm";
import { ForgotPasswordHelp } from "@/components/ForgotPasswordHelp";
import { IcalTokenSection } from "@/components/IcalTokenSection";
import { TotpSection } from "@/components/TotpSection";
import { NotificationPreferencesForm } from "@/components/NotificationPreferencesForm";
import { NotifyThisDevice } from "@/components/DeviceReminderToggle";
import { getVapidPublicKey, ownPushDevices } from "@/lib/notifications/push";
import { PreferencesForm } from "@/components/PreferencesForm";
import { OfflineDocumentsPanel } from "@/components/OfflineDocumentsPanel";
import { UnconfiguredNotice } from "@/components/UnconfiguredNotice";
import { hasNeverSetPassword } from "@/lib/confirmPassword";
import { findOtherAdmin } from "@/lib/removeMember";
import { ROLE_LABELS } from "@/lib/utils";
import { SETTINGS_ROUTES } from "@/lib/routeLabels";
import { SettingsDisclosure, SettingsLinkRow, SettingsRowList } from "@/components/SettingsRows";
import { PageShell } from "@/components/ui/PageShell";
import { SaveChangesGroup } from "@/components/SaveChangesGroup";

export const metadata: Metadata = { title: SETTINGS_ROUTES.settings.label };

export default async function SettingsPage() {
  const session = await auth();
  // auth() can now return null mid-render — a session is revoked as soon as
  // the account's sessionVersion moves (password/role change) or the account
  // is deleted, which the proxy won't have caught for an in-flight request.
  if (!session?.user) redirect("/login");

  const [user, smtpConfigured, ntfyConfigured, householdTimeZone, householdCurrency, vapidPublicKey, pushDevices, passkeyCount, otherAdmin, noPassword] =
    await Promise.all([
    prisma.user.findUnique({ where: { id: session.user.id } }),
    isSmtpConfigured(),
    isNtfyConfigured(),
    getHouseholdTimeZone(),
    getHouseholdCurrency(),
    getVapidPublicKey(),
    // #375 — the member's own devices only; other members' stay private.
    ownPushDevices(session.user.id),
    prisma.passkeyCredential.count({ where: { userId: session.user.id } }),
    findOtherAdmin(prisma, session.user.id),
    hasNeverSetPassword(session.user.id),
  ]);
  if (!user) redirect("/login");
  // #760: no feed URL from the localhost fallback.
  const appUrl = isAppUrlConfigured() ? env.appUrl : null;

  const pushOn = pushDevices.length;
  // #819 — "Email on" only when the server can send email.
  const emailSummary = !smtpConfigured ? "Email not set up" : user.emailReminders ? "Email on" : "Email off";
  const prefsSummary = [
    user.dateFormat,
    user.preferredCurrency,
    followsHouseholdTimeZone(user.timezone) ? "Household timezone" : user.timezone,
  ].join(" · ");

  return (
    <PageShell width="form">
      <h1 className="text-2xl font-medium">{SETTINGS_ROUTES.settings.label}</h1>
      <p className="text-sm text-muted">
        These settings only affect your own account, not the rest of the household. Settings shared by everyone
        are in{" "}
        <Link href={SETTINGS_ROUTES.household.href} className="underline">
          {SETTINGS_ROUTES.household.label}
        </Link>
        .
      </p>

      <SaveChangesGroup>
        <SettingsRowList>
          <SettingsDisclosure id="profile" icon={UserRound} label="Profile" summary={user.email}>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-xs text-muted">Name</dt>
                <dd className="text-sm font-medium break-words">{user.name}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted">Email</dt>
                <dd className="text-sm font-medium break-words">{user.email}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted">Role</dt>
                <dd className="text-sm font-medium">{ROLE_LABELS[user.role] ?? user.role}</dd>
              </div>
            </dl>
          </SettingsDisclosure>

          <SettingsDisclosure
            id="notifications"
            icon={BellRing}
            label="Notifications"
            summary={[emailSummary, `${pushOn} ${pushOn === 1 ? "device" : "devices"}`].join(" · ")}
          >
            <p className="mb-3 text-sm text-muted">
              Reminders are sent to each device with notifications on
              {smtpConfigured && ntfyConfigured ? ", by email and by the ntfy app" : smtpConfigured ? " and by email" : ntfyConfigured ? " and by the ntfy app" : ""}.{" "}
              {!smtpConfigured && !ntfyConfigured && (
                <span className="text-warning">
                  Email and ntfy, a free notification app, aren&apos;t set up
                  {user.role === "ADMIN" ? (
                    <>
                      {" "}
                      — set them up in{" "}
                      <Link href={SETTINGS_ROUTES.reminders.href} className="underline">
                        {SETTINGS_ROUTES.household.label} → {SETTINGS_ROUTES.reminders.label}
                      </Link>
                      .
                    </>
                  ) : (
                    " — ask an admin if you'd like them."
                  )}
                </span>
              )}
            </p>
            <div className="space-y-3">
              <NotifyThisDevice userId={user.id} vapidPublicKey={vapidPublicKey} devices={pushDevices} />
              <NotificationPreferencesForm emailReminders={user.emailReminders} />
            </div>
          </SettingsDisclosure>

          <SettingsDisclosure id="preferences" icon={SlidersHorizontal} label="Preferences" summary={prefsSummary}>
            <p className="mb-3 text-sm text-muted">
              How the app shows things to you: dates, your default currency for new records, your timezone, and
              number formatting (decimal and thousands separators). This doesn&apos;t change the app&apos;s
              display language.
            </p>
            <PreferencesForm
              dateFormat={user.dateFormat}
              preferredCurrency={user.preferredCurrency}
              timezone={user.timezone}
              householdTimeZone={householdTimeZone}
              region={user.region}
            />
            <p className="mt-4 text-xs text-muted">
              The household timezone is {householdTimeZone}. The household currency is {householdCurrency}.
              Reminders, due dates and household totals use those, whatever you pick here.{" "}
              {user.role === "ADMIN" ? (
                <Link href={SETTINGS_ROUTES.household.href} className="underline">
                  Change them in {SETTINGS_ROUTES.household.label}.
                </Link>
              ) : (
                "Only an admin can change them."
              )}
            </p>
          </SettingsDisclosure>

          <SettingsDisclosure id="password" icon={Lock} label="Password" summary="Change your password">
            <ChangePasswordForm />
          </SettingsDisclosure>

          <SettingsDisclosure
            id="two-factor"
            icon={ShieldCheck}
            label="Two-factor authentication"
            summary={isEncryptionConfigured() ? (user.totpEnabled ? "On" : "Off") : "Needs server setup"}
          >
            {isEncryptionConfigured() ? (
              <TotpSection enabled={user.totpEnabled} />
            ) : (
              <UnconfiguredNotice feature="two-factor authentication" />
            )}
          </SettingsDisclosure>

          <SettingsLinkRow
            href={SETTINGS_ROUTES.passkeys.href}
            icon={KeyRound}
            label={SETTINGS_ROUTES.passkeys.label}
            summary={passkeyCount === 0 ? "None yet" : `${passkeyCount} ${passkeyCount === 1 ? "passkey" : "passkeys"}`}
          />

          <SettingsDisclosure
            id="calendar-feed"
            icon={CalendarDays}
            label="Calendar feed"
            summary={user.icalTokenHash ? "On" : "Off"}
          >
            <IcalTokenSection hasToken={Boolean(user.icalTokenHash)} appUrl={appUrl} inRow />
          </SettingsDisclosure>

          <SettingsDisclosure
            id="downloaded-documents"
            icon={HardDriveDownload}
            label="Downloaded documents"
            summary="On this device"
          >
            <OfflineDocumentsPanel inRow />
          </SettingsDisclosure>

          <SettingsDisclosure
            id="delete-account"
            icon={UserX}
            label="Delete my account"
            summary={otherAdmin ? "Permanent" : "Needs another admin"}
          >
            <div className="space-y-3 text-sm">
              <p>
                <span className="font-medium">Deleted:</span> your sign-in details, passkeys, two-factor
                authentication, notifications, calendar feed, preferences and Assistant chats, plus any offline
                changes, on any device, that haven&apos;t synced. You&apos;re signed out on every device. This
                can&apos;t be undone.
              </p>
              <p>
                <span className="font-medium">Kept:</span> the household&apos;s records and documents, including
                the ones you added, which will say &quot;Added by a former member&quot;.
                Links you shared work until they expire. The Security log keeps your email
                address for 90 days. Existing backups keep everything they had.
              </p>
              {otherAdmin && !noPassword && <DeleteAccountForm />}
              {otherAdmin && noPassword && (
                <p>
                  You sign in without a password, and deleting your account needs one.{" "}
                  {smtpConfigured && appUrl ? (
                    <>
                      Set one with{" "}
                      <Link href="/forgot-password" className="underline">
                        Forgot password
                      </Link>
                      , sign in with it, then come back here.
                    </>
                  ) : (
                    <>
                      Password reset emails aren&apos;t set up for this household yet. <ForgotPasswordHelp />
                    </>
                  )}
                </p>
              )}
              {!otherAdmin && (
                <p>
                  You&apos;re the only admin, so you can&apos;t delete your account yet. Make someone else an admin in{" "}
                  <Link href={SETTINGS_ROUTES.users.href} className="underline">
                    {SETTINGS_ROUTES.household.label} → {SETTINGS_ROUTES.users.label}
                  </Link>{" "}
                  first.
                </p>
              )}
            </div>
          </SettingsDisclosure>
        </SettingsRowList>
      </SaveChangesGroup>
    </PageShell>
  );
}
