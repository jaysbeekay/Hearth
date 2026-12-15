import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getAppSetting, getEmailIngestConfig, isAppSettingSet } from "@/lib/appSettings";
import {
  invalidSenderEntries,
  parseAllowedSenders,
  parseRecentSkipped,
  RECENT_SKIPPED_KEY,
} from "@/lib/emailIngestion/parser";
import { formatTimestamp } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { saveEmailIngestSettings, testEmailIngestConnection } from "@/lib/actions/app-settings";
import { EmailIngestForm } from "@/components/AppSettingsForms";
import { SaveChangesGroup } from "@/components/SaveChangesGroup";
import { BackLink } from "@/components/BackLink";
import { SETTINGS_ROUTES, settingsBackLink } from "@/lib/routeLabels";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { sectionHeadingClass } from "@/lib/ui";

export const metadata: Metadata = { title: SETTINGS_ROUTES.ingestion.label };

export default async function IngestionSettingsPage() {
  const session = await auth();
  if (session?.user.role !== "ADMIN") redirect("/settings");

  const [emailIngest, emailIngestPasswordIsSet, recentSkippedValue, { dateFormat, displayTimeZone }] = await Promise.all([
    getEmailIngestConfig(),
    isAppSettingSet("emailIngest.password"),
    getAppSetting(RECENT_SKIPPED_KEY),
    getUserPreferences(),
  ]);
  const recentSkipped = parseRecentSkipped(recentSkippedValue);
  const invalidSenders = invalidSenderEntries(parseAllowedSenders(emailIngest.allowedSenders ?? ""));

  return (
    <PageShell width="form">
      <div>
        <BackLink {...settingsBackLink(SETTINGS_ROUTES.ingestion)} />
        <h1 className="text-2xl font-medium">{SETTINGS_ROUTES.ingestion.label}</h1>
        <p className="mt-1 text-sm text-muted">Ways for documents to reach the Inbox without opening Hearth.</p>
      </div>

      <SaveChangesGroup>
        <Card as="section" className="space-y-4">
          <div>
            <h2 className={sectionHeadingClass()}>Email ingestion</h2>
            <p className="text-xs text-muted mt-0.5">
              Forward or email a document to this mailbox and Hearth periodically checks it,
              guesses what type of document it is, and drops it in your Inbox for you to
              confirm — the sender is never trusted, so nothing is ever filed automatically.
            </p>
          </div>
          <EmailIngestForm
            action={saveEmailIngestSettings}
            testAction={testEmailIngestConnection}
            current={{
              host: emailIngest.host,
              port: emailIngest.port,
              secure: emailIngest.secure,
              user: emailIngest.user,
              mailbox: emailIngest.mailbox,
              allowedSenders: emailIngest.allowedSenders,
              passwordIsSet: emailIngestPasswordIsSet,
            }}
          />
          {invalidSenders.length > 0 && (
            <p role="alert" className="text-xs text-danger">
              Mail isn&apos;t being checked: the allowed senders list has entries that aren&apos;t an address or
              @domain ({invalidSenders.join(", ")}). Fix the list here or in EMAIL_INGEST_ALLOWED_SENDERS.
            </p>
          )}
          {recentSkipped.length > 0 && (
            <div className="text-xs text-muted">
              <p>
                Recently skipped because the sender isn&apos;t on the list. Each was marked as read; mark it unread in
                the mailbox to bring it in after updating the list.
              </p>
              <ul className="mt-1 list-disc pl-5">
                {recentSkipped.map((entry) => (
                  <li key={`${entry.at}-${entry.from}`}>
                    {entry.from}, {formatTimestamp(entry.at, dateFormat, displayTimeZone)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </SaveChangesGroup>
    </PageShell>
  );
}
