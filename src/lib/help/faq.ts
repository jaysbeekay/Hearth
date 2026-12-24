// Help page FAQ (#362). Wherever an answer names a page, a tab or a
// Settings section, it's written in [[double brackets]], as one label or a
// " → " path ("[[Household settings → Modules]]"). The Help page
// shows those in bold, and tests/unit/help-faq-labels.test.ts checks every
// one against the real labels in nav-items.ts and src/lib/routeLabels.ts,
// so a renamed page can't leave Help pointing at something that's gone.

export interface FaqEntry {
  q: string;
  a: string;
}

export interface FaqSection {
  heading: string;
  entries: FaqEntry[];
}

export const FAQ_SECTIONS: FaqSection[] = [
  {
    heading: "Getting started",
    entries: [
      {
        q: "What are modules, and can I turn them on or off later?",
        a: "[[Inventory]], [[Properties]], [[Travel]], [[Vehicles]] and [[Wealth]] are optional modules you can turn on at first-run setup or any time afterwards from [[Household settings → Modules]]. Turning a module off hides it from navigation but keeps its data — nothing is deleted. [[Contracts]], [[Warranties]] and [[Documents]] are always on.",
      },
      {
        q: "How do I invite another household member?",
        a: "From [[Household settings → Members]]. If email (SMTP) is configured, they get an invite link that expires after 48 hours and set their own password. Otherwise, you set a temporary password for them directly. There's no public sign-up — every account is invited by an admin.",
      },
      {
        q: "What's the difference between Admin, Member, and Read-only roles?",
        a: "Everyone in the household sees the same contracts, trips, properties and other records — role doesn't affect what you can see. It decides what you can do: Read-only can't change anything, Member can add, edit and delete the household's records, and Admin can also manage household members, webhooks, backups and modules.",
      },
      {
        q: "Is anything I add private to me, or can every household member see it?",
        a: "Every contract, warranty, document, trip, property, vehicle, item and wealth record is visible to the whole household — there's no per-record or per-person privacy setting. The one exception is [[Assistant]] conversations, which stay private to whoever started them. If you're uploading something sensitive (a payslip, a passport scan), keep in mind everyone with a household account can see it.",
      },
      {
        q: "Are there keyboard shortcuts?",
        a: "⌘K (Ctrl+K on Windows and Linux) opens search from any page. When a notification appears at the bottom of the screen, Alt+T (Option+T on a Mac) moves to its button, such as Undo after a delete, and keeps it open while you're there. Press Enter to use it, or Escape to close it; either way you're taken back to where you were.",
      },
    ],
  },
  {
    heading: "Documents & AI extraction",
    entries: [
      {
        q: "How does auto-fill work when I upload a document?",
        a: "Hearth reads the text of the document, then matches fields with built-in rules. If you've set up an AI provider, it's asked when the rules found fewer than two details, a contract, warranty or lease has no end date, or a warranty has no description. A value the rules read next to a clear label is kept over the AI's.",
      },
      {
        q: "What do the different highlight colours on auto-filled fields mean?",
        a: "An accent-coloured highlight means the field was matched by the built-in rules. A blue highlight means AI helped read the document. Either way, check highlighted fields before saving — auto-fill is a starting point, not a guarantee.",
      },
      {
        q: "Is my document sent anywhere when using AI extraction?",
        a: "Only if you've configured a cloud AI provider yourself, in [[Household settings → AI & privacy → AI document extraction]]. In that case, the document is sent directly to that provider using your own API key whenever the built-in rules miss something important; that page lists exactly when. A document waiting in the Inbox is sent at most once for each type you try, not each time you open the Inbox, unless the request to the provider failed or you choose Repeat scan. Without one, extraction stays local — either the built-in rules or an optional local Ollama server you point at.",
      },
      {
        q: "What happens to a document I upload without attaching it to a record?",
        a: "It goes to [[Documents → Inbox]], so you can review it and attach it to a record later instead of losing it.",
      },
    ],
  },
  {
    heading: "Reminders",
    entries: [
      {
        q: "How do reminders work?",
        a: "A scheduled check compares your contracts, warranties and vehicles against their reminder thresholds (30, 14, 7 and 1 days before by default) and sends a reminder in every way that's set up: notifications on a device, email, ntfy (a free notification app) or webhooks.",
      },
      {
        q: "I added a contract that's already overdue — will I get a flood of reminders?",
        a: "No. Crossing several reminder thresholds at once (for example, adding a contract that's already 20 days overdue) sends one catch-up reminder per channel, not one per threshold.",
      },
      {
        q: "Can I trigger the reminder check from an external scheduler instead?",
        a: "Yes — POST to /api/cron with the x-cron-secret header, if CRON_SECRET is configured. One call also runs the backup, email ingestion and price refresh when they are due.",
      },
    ],
  },
  {
    heading: "Backups",
    entries: [
      {
        q: "Where can backups be stored?",
        a: "S3-compatible storage (AWS S3, Backblaze B2, Cloudflare R2, MinIO, etc.), SFTP, or a local folder on the server. Only one destination is active at a time, chosen in [[Household settings → Backups]].",
      },
      {
        q: "Are backups encrypted?",
        a: "Yes — every backup is encrypted (AES-256-GCM) before upload. This needs an encryption key configured on the server; without one, offsite backups stay off.",
      },
      {
        q: "How often do backups run, and how many are kept?",
        a: "Both are configurable — a schedule for how often, and how many recent backups to keep before older ones are removed.",
      },
    ],
  },
  {
    heading: "Security",
    entries: [
      {
        q: "What's the difference between passkeys and two-factor authentication (TOTP)?",
        a: "They're separate, optional second factors for each person — you can use either, both, or neither. Passkeys (Face ID, Touch ID, or a security key) need the server's URL to be configured, and are managed in [[My account → Passkeys]]. TOTP works with any standard authenticator app (Google Authenticator, 1Password, Authy, etc.) and doesn't need that.",
      },
      {
        q: "I lost access to my authenticator app — how do I sign in?",
        a: "Use one of the one-time recovery codes shown when you first turned on two-factor authentication. Each code works once. If you no longer have those either, ask your household admin for help.",
      },
      {
        q: "How do I reset a forgotten password?",
        a: "If email (SMTP) is configured for your household, use \"Forgot your password?\" on the sign-in page. If it isn't, ask your household admin to set a new password for you from [[Household settings → Members]]. You'll be signed out everywhere and asked to choose your own password when you next sign in. An admin who is locked out uses the server's reset-password command instead.",
      },
      {
        q: "Can I create my own account?",
        a: "No — accounts are invite-only. An admin adds you from [[Household settings → Members]], or (if GitHub sign-in is enabled) you can sign in with GitHub once an admin has invited your email address.",
      },
      {
        q: "How do I delete my account?",
        a: "Open [[My account]], then Delete my account, and confirm with your password. The household's records stay, and the Security log keeps your email address for 90 days. If you're the only admin, make someone else an admin first.",
      },
    ],
  },
  {
    heading: "Offline mode",
    entries: [
      {
        q: "Does this work without a connection to my home server?",
        a: "Pages you've already visited stay readable. Anything you change while offline is saved on your device and synced automatically once you reconnect.",
      },
      {
        q: "Where do my offline edits show up before they sync?",
        a: "As a \"Pending sync\" card on the matching list page ([[Contracts]], [[Warranties]], [[Vehicles]], [[Travel]] or [[Properties]]) — you can still edit or discard them before they've synced.",
      },
    ],
  },
  {
    heading: "Troubleshooting",
    entries: [
      {
        q: "A module I turned on isn't showing up in navigation.",
        a: "Check it's actually on in [[Household settings → Modules]] — turning it on there is what adds it to the navigation. [[Contracts]], [[Warranties]] and [[Documents]] are always shown.",
      },
      {
        q: "The Assistant isn't in my navigation.",
        a: "[[Assistant]] is off unless the household turns it on. An admin can turn it on and choose a chat AI provider in [[Household settings → AI & privacy → AI Assistant]]; it appears once both are done. Turning the Assistant off doesn't affect AI document extraction, which has its own settings on the same page.",
      },
      {
        q: "A record another household member added doesn't show up for me.",
        a: "Contracts, trips, properties and other records belong to the whole household — every member sees and can edit the same records, whoever added them. If something seems to be missing, try refreshing first; it isn't expected.",
      },
    ],
  },
];

/** Splits an answer into plain text (even indices) and [[label]] references (odd indices). */
export function splitFaqAnswer(answer: string): string[] {
  return answer.split(/\[\[(.+?)\]\]/);
}

/** Every [[label]] or [[path → to → page]] an answer references, each as its path segments. */
export function faqReferences(answer: string): string[][] {
  return splitFaqAnswer(answer)
    .filter((_, i) => i % 2 === 1)
    .map((ref) => ref.split(" → "));
}
