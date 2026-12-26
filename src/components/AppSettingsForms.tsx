"use client";

import { useActionState, useState } from "react";
import { testSmtpSettings, testNtfySettings, testOllamaConnection } from "@/lib/actions/app-settings";
import type { ActionState } from "@/lib/actions/auth";
import { GroupedSubmit } from "@/components/SaveChangesGroup";
import { withConnectionErrors } from "@/lib/withConnectionErrors";
import { SchedulePicker } from "@/components/SchedulePicker";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { SelectWrapper, inputClass, selectClass } from "@/components/SelectWrapper";
import { TestConnectionButton } from "@/components/TestConnectionButton";
import { BACKUP_DESTINATION_LABELS, type BackupDestinationChoice } from "@/lib/backupDestination";
import { bannerClass, settingsActionRowClass, checkboxLabelClass } from "@/lib/ui";
import { CurrencyOptions } from "@/components/CurrencySelect";
import { smtpFromWarning } from "@/lib/smtpFrom";

const checkboxClass = "size-4 rounded border-border accent-accent";

function SensitiveField({ id, name, isSet }: { id: string; name: string; isSet: boolean }) {
  return (
    <input
      type="password"
      id={id}
      name={name}
      placeholder={isSet ? "••••••••  (leave blank to keep)" : "Enter value"}
      autoComplete="off"
      className={inputClass}
    />
  );
}

// ─── SMTP ────────────────────────────────────────────────────────────────────

export function SmtpForm({
  action,
  current,
  appUrlConfigured,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    from: string;
    sentFrom: string;
    passwordIsSet: boolean;
  };
  appUrlConfigured: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  const fromWarning = smtpFromWarning(current);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      {fromWarning && <p className={bannerClass("warning")}>{fromWarning}</p>}
      {!appUrlConfigured && (
        <p className={bannerClass("warning")}>
          APP_URL isn&apos;t set, so password-reset emails and invitations are off, and
          reminders leave out their links. Set APP_URL to this app&apos;s real address (see
          .env.example). Passkeys also stay off until it&apos;s set.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="SMTP host" htmlFor="smtpHost">
          <input id="smtpHost" name="smtpHost" defaultValue={current.host} placeholder="mail.example.com" className={inputClass} />
        </Field>
        <Field label="Port" htmlFor="smtpPort">
          <input id="smtpPort" name="smtpPort" type="number" defaultValue={current.port || 587} className={inputClass} />
        </Field>
        <Field label="Username" htmlFor="smtpUser">
          <input id="smtpUser" name="smtpUser" defaultValue={current.user} placeholder="user@example.com" className={inputClass} />
        </Field>
        <Field label="Password" htmlFor="smtpPassword">
          <SensitiveField id="smtpPassword" name="smtpPassword" isSet={current.passwordIsSet} />
        </Field>
        <Field label="From address" htmlFor="smtpFrom" hint="Blank sends as the username, if it's an email address">
          <input id="smtpFrom" name="smtpFrom" defaultValue={current.from} placeholder="Hearth <hearth@example.com>" className={inputClass} />
        </Field>
        <Field label="" htmlFor="smtpSecure" hint="Enable for port 465 (implicit TLS)">
          <div className="flex items-center gap-2 pt-1">
            <input id="smtpSecure" name="smtpSecure" type="checkbox" defaultChecked={current.secure} className={checkboxClass} />
            <label htmlFor="smtpSecure" className={checkboxLabelClass}>Use TLS</label>
          </div>
        </Field>
      </div>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      {current.host && current.user && (
        <p className="text-xs text-muted">
          Testing sends against the saved settings, so save your changes first if you just edited them.
        </p>
      )}
      <div className={settingsActionRowClass}>
        {current.host && current.user ? (
          <TestConnectionButton action={testSmtpSettings} label="Send test email" inRow />
        ) : (
          <span />
        )}
        <GroupedSubmit state={state}>Save email settings</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Email ingestion ─────────────────────────────────────────────────────────

export function EmailIngestForm({
  action,
  testAction,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  testAction: () => Promise<ActionState>;
  current: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    mailbox: string;
    allowedSenders: string;
    passwordIsSet: boolean;
  };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="IMAP host" htmlFor="emailIngestHost">
          <input id="emailIngestHost" name="emailIngestHost" defaultValue={current.host} placeholder="imap.example.com" className={inputClass} />
        </Field>
        <Field label="Port" htmlFor="emailIngestPort">
          <input id="emailIngestPort" name="emailIngestPort" type="number" defaultValue={current.port || 993} className={inputClass} />
        </Field>
        <Field label="Username" htmlFor="emailIngestUser">
          <input id="emailIngestUser" name="emailIngestUser" defaultValue={current.user} placeholder="documents@example.com" className={inputClass} />
        </Field>
        <Field label="Password" htmlFor="emailIngestPassword">
          <SensitiveField id="emailIngestPassword" name="emailIngestPassword" isSet={current.passwordIsSet} />
        </Field>
        <Field label="Mailbox folder" htmlFor="emailIngestMailbox">
          <input id="emailIngestMailbox" name="emailIngestMailbox" defaultValue={current.mailbox || "INBOX"} placeholder="INBOX" className={inputClass} />
        </Field>
        <Field
          label="Allowed senders"
          htmlFor="emailIngestAllowedSenders"
          hint="Addresses or @domains (that exact domain, not its subdomains), separated by commas. Mail from anyone else is marked read and skipped, so use a mailbox kept for Hearth, not a personal inbox. Leave empty to accept any sender, or the list in EMAIL_INGEST_ALLOWED_SENDERS if that is set. Sender addresses can be forged, so this keeps out strangers, not a determined attacker."
        >
          <input id="emailIngestAllowedSenders" name="emailIngestAllowedSenders" defaultValue={current.allowedSenders} placeholder="you@example.com, @family.example" className={inputClass} />
        </Field>
        <Field label="" htmlFor="emailIngestSecure" hint="Enable for implicit TLS (typically port 993)">
          <div className="flex items-center gap-2 pt-1">
            <input id="emailIngestSecure" name="emailIngestSecure" type="checkbox" defaultChecked={current.secure} className={checkboxClass} />
            <label htmlFor="emailIngestSecure" className={checkboxLabelClass}>Use TLS</label>
          </div>
        </Field>
      </div>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      {current.host && current.user && (
        <p className="text-xs text-muted">
          Testing connects against the saved settings, so save your changes first if you just edited
          them.
        </p>
      )}
      <div className={settingsActionRowClass}>
        {current.host && current.user ? (
          <TestConnectionButton action={testAction} label="Test connection" inRow />
        ) : (
          <span />
        )}
        <GroupedSubmit state={state}>Save email ingestion settings</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── ntfy ────────────────────────────────────────────────────────────────────

export function NtfyForm({
  action,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: { url: string; topic: string; tokenIsSet: boolean };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="ntfy server URL" htmlFor="ntfyUrl" hint="Default: https://ntfy.sh">
          <input id="ntfyUrl" name="ntfyUrl" defaultValue={current.url} placeholder="https://ntfy.sh" className={inputClass} />
        </Field>
        <Field label="Topic" htmlFor="ntfyTopic">
          <input id="ntfyTopic" name="ntfyTopic" defaultValue={current.topic} placeholder="my-secret-topic" className={inputClass} />
        </Field>
        <Field label="Access token" htmlFor="ntfyToken" hint="Optional. Needed for private topics.">
          <SensitiveField id="ntfyToken" name="ntfyToken" isSet={current.tokenIsSet} />
        </Field>
      </div>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      {current.url && current.topic && (
        <p className="text-xs text-muted">
          Testing sends against the saved settings, so save your changes first if you just edited them.
        </p>
      )}
      <div className={settingsActionRowClass}>
        {current.url && current.topic ? (
          <TestConnectionButton action={testNtfySettings} label="Send test notification" inRow />
        ) : (
          <span />
        )}
        <GroupedSubmit state={state}>Save ntfy settings</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Ollama ──────────────────────────────────────────────────────────────────

export function OllamaForm({
  action,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: { baseUrl: string; model: string };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Ollama base URL" htmlFor="ollamaBaseUrl">
          <input id="ollamaBaseUrl" name="ollamaBaseUrl" defaultValue={current.baseUrl} placeholder="http://localhost:11434" className={inputClass} />
        </Field>
        <Field label="Model" htmlFor="ollamaModel">
          <input id="ollamaModel" name="ollamaModel" defaultValue={current.model} placeholder="llama3" className={inputClass} />
        </Field>
      </div>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      {current.baseUrl && (
        <p className="text-xs text-muted">
          Testing connects using the saved settings, so save your changes first if you just edited them.
        </p>
      )}
      <div className={settingsActionRowClass}>
        {current.baseUrl ? (
          <TestConnectionButton action={testOllamaConnection} label="Test connection" inRow />
        ) : (
          <span />
        )}
        <GroupedSubmit state={state}>Save Ollama settings</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Barcode ─────────────────────────────────────────────────────────────────

export function BarcodeForm({
  action,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: { enabled: boolean; apiKeyIsSet: boolean };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="" htmlFor="barcodeEnabled">
          <div className="flex items-center gap-2 pt-1">
            <input id="barcodeEnabled" name="barcodeEnabled" type="checkbox" defaultChecked={current.enabled} className={checkboxClass} />
            <label htmlFor="barcodeEnabled" className={checkboxLabelClass}>Enable barcode lookup</label>
          </div>
        </Field>
        <Field label="UPCitemdb API key" htmlFor="barcodeApiKey" hint="Optional. Without it, the rate-limited free tier is used.">
          <SensitiveField id="barcodeApiKey" name="barcodeApiKey" isSet={current.apiKeyIsSet} />
        </Field>
      </div>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save barcode settings</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Backup destination ──────────────────────────────────────────────────────
// A single destination is active at a time (not "every configured
// destination runs"), selected from this dropdown. Switching the selection
// doesn't discard the other destinations' previously-saved credentials —
// they're just inactive until selected again.

export function BackupDestinationForm({
  action,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: {
    destination: BackupDestinationChoice;
    local: { path: string };
    s3: {
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      forcePathStyle: boolean;
      secretKeyIsSet: boolean;
    };
    sftp: {
      host: string;
      port: number;
      username: string;
      remotePath: string;
      hostKeyFingerprint: string;
      passwordIsSet: boolean;
      privateKeyIsSet: boolean;
    };
  };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  const [destination, setDestination] = useState<BackupDestinationChoice>(current.destination);

  return (
    <form action={formAction} data-save-group className="space-y-4">
      <Field label="Backup destination" htmlFor="destination">
        <SelectWrapper>
          <select
            id="destination"
            name="destination"
            value={destination}
            onChange={(e) => setDestination(e.target.value as BackupDestinationChoice)}
            className={selectClass}
          >
            {(Object.keys(BACKUP_DESTINATION_LABELS) as BackupDestinationChoice[]).map((value) => (
              <option key={value} value={value}>
                {BACKUP_DESTINATION_LABELS[value]}
              </option>
            ))}
          </select>
        </SelectWrapper>
      </Field>

      {destination === "LOCAL" && (
        <Field
          label="Backup directory"
          htmlFor="localPath"
          hint="Point this at a path inside your existing data volume (e.g. ./data/backups) so it's covered by whatever you already back up."
        >
          <input id="localPath" name="localPath" defaultValue={current.local.path} placeholder="./data/backups" className={inputClass} />
        </Field>
      )}

      {destination === "S3" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Endpoint" htmlFor="s3Endpoint" hint="Leave blank for AWS S3">
            <input id="s3Endpoint" name="s3Endpoint" defaultValue={current.s3.endpoint} placeholder="https://s3.example.com" className={inputClass} />
          </Field>
          <Field label="Region" htmlFor="s3Region">
            <input id="s3Region" name="s3Region" defaultValue={current.s3.region} placeholder="auto" className={inputClass} />
          </Field>
          <Field label="Bucket" htmlFor="s3Bucket">
            <input id="s3Bucket" name="s3Bucket" defaultValue={current.s3.bucket} placeholder="my-backups" className={inputClass} />
          </Field>
          <Field label="Access key ID" htmlFor="s3AccessKeyId">
            <input id="s3AccessKeyId" name="s3AccessKeyId" defaultValue={current.s3.accessKeyId} className={inputClass} />
          </Field>
          <Field label="Secret access key" htmlFor="s3SecretAccessKey">
            <SensitiveField id="s3SecretAccessKey" name="s3SecretAccessKey" isSet={current.s3.secretKeyIsSet} />
          </Field>
          <Field label="" htmlFor="s3ForcePathStyle">
            <div className="flex items-center gap-2 pt-1">
              <input id="s3ForcePathStyle" name="s3ForcePathStyle" type="checkbox" defaultChecked={current.s3.forcePathStyle} className={checkboxClass} />
              <label htmlFor="s3ForcePathStyle" className={checkboxLabelClass}>Force path-style URLs</label>
            </div>
          </Field>
        </div>
      )}

      {destination === "SFTP" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Host" htmlFor="sftpHost">
            <input id="sftpHost" name="sftpHost" defaultValue={current.sftp.host} placeholder="sftp.example.com" className={inputClass} />
          </Field>
          <Field label="Port" htmlFor="sftpPort">
            <input id="sftpPort" name="sftpPort" type="number" defaultValue={current.sftp.port || 22} className={inputClass} />
          </Field>
          <Field label="Username" htmlFor="sftpUsername">
            <input id="sftpUsername" name="sftpUsername" defaultValue={current.sftp.username} className={inputClass} />
          </Field>
          <Field label="Remote path" htmlFor="sftpRemotePath">
            <input id="sftpRemotePath" name="sftpRemotePath" defaultValue={current.sftp.remotePath} placeholder="/backups" className={inputClass} />
          </Field>
          <Field label="Password" htmlFor="sftpPassword" hint="Use password or private key, or both">
            <SensitiveField id="sftpPassword" name="sftpPassword" isSet={current.sftp.passwordIsSet} />
          </Field>
          <Field label="Private key (PEM)" htmlFor="sftpPrivateKey">
            <SensitiveField id="sftpPrivateKey" name="sftpPrivateKey" isSet={current.sftp.privateKeyIsSet} />
          </Field>
          <Field
            label="Host key fingerprint"
            htmlFor="sftpHostKeyFingerprint"
            hint="Recommended. One or more SHA256 fingerprints, separated by commas. Read them on the server itself with ssh-keygen -lf on each /etc/ssh/ssh_host_*_key.pub, and save all of them. Left empty, any server answering at this address is accepted."
          >
            <input
              id="sftpHostKeyFingerprint"
              name="sftpHostKeyFingerprint"
              defaultValue={current.sftp.hostKeyFingerprint}
              placeholder="SHA256:…"
              className={inputClass}
            />
          </Field>
        </div>
      )}

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save backup destination</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Schedules ───────────────────────────────────────────────────────────────
// #363 — plain-language pickers that write the cron string. The scheduler
// re-reads them every minute (src/instrumentation.ts), so no restart.

export function ReminderScheduleForm({
  action,
  current,
  serverTimeZone,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: { cron: string; defaultDays: string };
  serverTimeZone: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <SchedulePicker
        id="reminderCron"
        name="reminderCron"
        label="Check for reminders"
        defaultCron={current.cron}
        hint={`Times are in the server's timezone (${serverTimeZone}).`}
      />
      <Field label="Default reminder thresholds" htmlFor="reminderDefaultDays" hint="Days before the date, comma-separated, e.g. 30,14,7,1. Used by records that don't set their own.">
        <input id="reminderDefaultDays" name="reminderDefaultDays" defaultValue={current.defaultDays} placeholder="30,14,7,1" className={inputClass} />
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save reminder schedule</GroupedSubmit>
      </div>
    </form>
  );
}

/** The intervals offered for Cost reviews; a saved one outside the list is offered too. */
const COST_REVIEW_MONTH_CHOICES = [3, 6, 12, 24];

export function CostReviewForm({
  action,
  current,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  /** Months between Cost reviews, or null while they are off. */
  current: number | null;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  const choices = [...new Set([...COST_REVIEW_MONTH_CHOICES, ...(current == null ? [] : [current])])].sort((a, b) => a - b);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <Field
        label="Review recurring costs every"
        htmlFor="costReviewMonths"
        hint="Applies to contracts that renew automatically, have a cost and have no notice deadline. Each one comes up in Needs attention, with reminders, until someone marks it still needed or cancels it."
      >
        <SelectWrapper>
          <select id="costReviewMonths" name="costReviewMonths" defaultValue={current == null ? "off" : String(current)} className={selectClass}>
            <option value="off">Off</option>
            {choices.map((months) => (
              <option key={months} value={months}>
                {months === 1 ? "1 month" : `${months} months`}
              </option>
            ))}
          </select>
        </SelectWrapper>
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save cost reviews</GroupedSubmit>
      </div>
    </form>
  );
}

export function BackupScheduleForm({
  action,
  current,
  serverTimeZone,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  current: { cron: string; retentionCount: number };
  serverTimeZone: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <SchedulePicker
        id="backupCron"
        name="backupCron"
        label="Run automatic backups"
        defaultCron={current.cron}
        hint={`Times are in the server's timezone (${serverTimeZone}).`}
      />
      <Field label="Backup retention" htmlFor="retentionCount" hint="Number of backups to keep per destination">
        <input id="retentionCount" name="retentionCount" type="number" min={1} defaultValue={current.retentionCount} className={inputClass} />
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save backup schedule</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── Household timezone ───────────────────────────────────────────────────────

export function HouseholdTimeZoneForm({
  action,
  current,
  serverDefault,
  choices,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  /** The saved setting, or "" when the server default applies. */
  current: string;
  serverDefault: string;
  /** From householdTimeZoneChoices(current), so `current` is always listed. */
  choices: { common: string[]; others: string[] };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <Field label="Timezone" htmlFor="householdTimeZone">
        <SelectWrapper>
          <select id="householdTimeZone" name="householdTimeZone" defaultValue={current} className={selectClass}>
            <option value="">Server default ({serverDefault})</option>
            <optgroup label="Common">
              {choices.common.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </optgroup>
            <optgroup label="All timezones">
              {choices.others.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </optgroup>
          </select>
        </SelectWrapper>
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save timezone</GroupedSubmit>
      </div>
    </form>
  );
}

export function HouseholdCurrencyForm({
  action,
  current,
  fallback,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  /** The saved setting, or "" when the first admin's preferred currency applies. */
  current: string;
  /** What applies while `current` is "". */
  fallback: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <Field label="Currency" htmlFor="householdCurrency">
        <SelectWrapper>
          <select id="householdCurrency" name="householdCurrency" defaultValue={current} className={selectClass}>
            <option value="">First admin&apos;s currency ({fallback})</option>
            <CurrencyOptions current={current} />
          </select>
        </SelectWrapper>
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save currency</GroupedSubmit>
      </div>
    </form>
  );
}

// ─── AviationStack ────────────────────────────────────────────────────────────

export function AviationStackForm({
  action,
  isKeySet,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  isKeySet: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(withConnectionErrors(action), null);
  return (
    <form action={formAction} data-save-group className="space-y-4">
      <Field
        label="API key"
        htmlFor="aviationstackApiKey"
        hint="Free plan uses HTTP endpoints only (100 req/month). Basic plan ($9.99/mo) enables HTTPS and 1 000 req/month. Use it if Hearth is behind a reverse proxy."
      >
        <SensitiveField id="aviationstackApiKey" name="aviationstackApiKey" isSet={isKeySet} />
      </Field>
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      <div className="flex justify-end empty:hidden">
        <GroupedSubmit state={state}>Save</GroupedSubmit>
      </div>
    </form>
  );
}
