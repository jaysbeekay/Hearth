import type { Metadata } from "next";
import Link from "next/link";
import { isSmtpConfigured } from "@/lib/appSettings";
import { isAppUrlConfigured } from "@/lib/env";
import { ForgotPasswordForm } from "@/components/ForgotPasswordForm";
import { ForgotPasswordHelp } from "@/components/ForgotPasswordHelp";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { inlineLinkClass, centeredPageClass, tapAreaClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Reset password" };
export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  // A reset link needs APP_URL as well as SMTP (#773): without it the link
  // would point at localhost, so the action sends nothing.
  const smtpConfigured = (await isSmtpConfigured()) && isAppUrlConfigured();

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-2xl font-medium">Reset your password</h1>
          <p className="text-sm text-muted">
            {smtpConfigured ? (
              "Enter your email and we'll send you a link to reset your password."
            ) : (
              <>
                Password reset emails aren&apos;t set up for this household yet. <ForgotPasswordHelp />
              </>
            )}
          </p>
        </div>

        {smtpConfigured && (
          <Card>
            <ForgotPasswordForm />
          </Card>
        )}

        <p className="text-center text-sm text-muted">
          <Link href="/login" className={`${inlineLinkClass} ${tapAreaClass}`}>
            Back to sign in
          </Link>
        </p>
      </PageShell>
    </main>
  );
}
