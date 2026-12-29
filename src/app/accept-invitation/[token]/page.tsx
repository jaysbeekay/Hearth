import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/lib/crypto";
import { AcceptInvitationForm } from "@/components/AcceptInvitationForm";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { inlineLinkClass, centeredPageClass, tapAreaClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Accept invitation" };
export const dynamic = "force-dynamic";

function isTokenValid(
  inviteToken: { purpose: string; usedAt: Date | null; expiresAt: Date } | null,
) {
  return Boolean(
    inviteToken &&
      inviteToken.purpose === "INVITE" &&
      !inviteToken.usedAt &&
      inviteToken.expiresAt.getTime() > Date.now(),
  );
}

export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const inviteToken = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  const valid = isTokenValid(inviteToken);

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-2xl font-medium">Welcome to Hearth</h1>
          {!valid && (
            <p className="text-sm text-muted">
              This invitation link is invalid or has expired. Ask an admin to invite you again.
            </p>
          )}
        </div>

        {valid ? (
          <Card>
            <AcceptInvitationForm token={token} />
          </Card>
        ) : (
          <p className="text-center text-sm text-muted">
            <Link href="/login" className={`${inlineLinkClass} ${tapAreaClass}`}>
              Back to sign in
            </Link>
          </p>
        )}
      </PageShell>
    </main>
  );
}
