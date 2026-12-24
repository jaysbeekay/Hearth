import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Trash2 } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteUser } from "@/lib/actions/auth";
import { isSmtpConfigured } from "@/lib/appSettings";
import { ConfirmForm } from "@/components/ConfirmForm";
import { CreateUserForm } from "@/components/CreateUserForm";
import { MemberRoleForm } from "@/components/MemberRoleForm";
import { SetMemberPasswordForm } from "@/components/SetMemberPasswordForm";
import { formatTimestamp, ROLE_LABELS } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { BackLink } from "@/components/BackLink";
import { SETTINGS_ROUTES, settingsBackLink } from "@/lib/routeLabels";
import { Card } from "@/components/ui/Card";
import { buttonClass, sectionHeadingClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";

export const metadata: Metadata = { title: SETTINGS_ROUTES.users.label };

export default async function ManageUsersPage() {
  const session = await auth();
  if (session?.user.role !== "ADMIN") {
    redirect("/settings");
  }

  const [users, { dateFormat, displayTimeZone }, smtpConfigured] = await Promise.all([
    prisma.user.findMany({ orderBy: { createdAt: "asc" } }),
    getUserPreferences(),
    isSmtpConfigured(),
  ]);

  return (
    <PageShell width="form">
      <BackLink {...settingsBackLink(SETTINGS_ROUTES.users)} />
      <h1 className="text-2xl font-medium">{SETTINGS_ROUTES.users.label}</h1>

      <Card as="section">
        <ul className="@container divide-y divide-border" data-focus-list>
          {users.map((user) => (
            // #859: the controls go under the name when the list is narrow (a
            // phone), where one row squeezed the role menu until it was empty.
            <li key={user.id} data-focus-row className="flex flex-col gap-2 py-3 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {user.name} <span className="text-muted">· {ROLE_LABELS[user.role] ?? user.role}</span>
                </p>
                <p className="text-xs text-muted">
                  {user.email} · joined {formatTimestamp(user.createdAt, dateFormat, displayTimeZone)}
                </p>
                {/* #939 — under the name, so the role menu and Remove keep their row. Another
                    admin is reset with the server command (#810). */}
                {user.id !== session.user.id && user.role !== "ADMIN" && (
                  <div className="mt-2">
                    <SetMemberPasswordForm userId={user.id} name={user.name} />
                  </div>
                )}
              </div>
              {user.id !== session.user.id && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <MemberRoleForm userId={user.id} role={user.role} name={user.name} />
                  <ConfirmForm
                    removesRow
                    action={deleteUser.bind(null, user.id)}
                    confirmText={`Remove ${user.name} from the household? Their records and documents stay with the household. The Security log keeps their email address for 90 days.`}
                    actionLabel={`Remove ${user.name}`}
                    ariaLabel={`Remove ${user.name} from the household`}
                    className={buttonClass("quiet", { icon: true }, "text-muted hover:text-danger")}
                  >
                    <Trash2 size={16} />
                  </ConfirmForm>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card as="section">
        <h2 className={sectionHeadingClass("mb-3")}>Add a household member</h2>
        <CreateUserForm smtpConfigured={smtpConfigured} />
      </Card>
    </PageShell>
  );
}
