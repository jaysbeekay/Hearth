import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { SignOutButton } from "@/components/SignOutButton";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { centeredPageClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Choose your password" };
export const dynamic = "force-dynamic";

/**
 * #939 — where the (app) layout sends a member whose password an admin chose.
 * Outside the (app) group, so it doesn't redirect to itself.
 */
export default async function ChangeTemporaryPasswordPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.mustChangePassword) redirect("/dashboard");

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-2xl font-medium">Choose your own password</h1>
          <p className="text-sm text-muted">
            An admin set the password you signed in with. Replace it with one only you know, then sign in again.
          </p>
        </div>
        <Card>
          <ChangePasswordForm currentLabel="Temporary password" />
        </Card>
        <div className="flex justify-center">
          <SignOutButton />
        </div>
      </PageShell>
    </main>
  );
}
