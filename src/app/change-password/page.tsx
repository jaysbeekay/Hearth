import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authIncludingPasswordChangeDue, signOut } from "@/lib/auth";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { SubmitButton } from "@/components/SubmitButton";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { centeredPageClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Choose your password" };
export const dynamic = "force-dynamic";

async function signOutFromHere() {
  "use server";
  await signOut({ redirectTo: "/login" });
}

// #939 — the only page open to a member who is still on the temporary
// password an admin chose for them (src/lib/passwordChangeDue.ts).
export default async function ChangePasswordPage() {
  const session = await authIncludingPasswordChangeDue();
  if (!session?.user) redirect("/login");
  if (!session.user.mustChangePassword) redirect("/");

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-2xl font-medium">Choose your password</h1>
          <p className="text-sm text-muted">
            An admin set a temporary password for you. Choose your own to carry on. You&apos;ll
            then sign in again with the new one.
          </p>
        </div>

        <Card>
          <ChangePasswordForm currentPasswordLabel="Temporary password" />
        </Card>

        <form action={signOutFromHere} className="flex justify-center">
          <SubmitButton variant="quiet" pendingText="Signing out…">
            Sign out
          </SubmitButton>
        </form>
      </PageShell>
    </main>
  );
}
