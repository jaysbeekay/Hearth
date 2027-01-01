import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { SetupForm } from "@/components/SetupForm";
import { suggestedCurrency } from "@/lib/currencyCodes";
import { isSetupTokenRequired } from "@/lib/env";
import { ChangeServerLink } from "@/components/ChangeServerLink";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { centeredPageClass } from "@/lib/ui";
import { BrandLockup } from "@/components/BrandMark";

export const metadata: Metadata = { title: "Set up" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const userCount = await prisma.user.count();
  if (userCount > 0) {
    redirect("/login");
  }

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <BrandLockup />
          <h1 className="mt-4 text-2xl font-medium">Set up Hearth</h1>
          <p className="text-sm text-muted">
            Create the first admin account for your household.
          </p>
        </div>
        <Card>
          <SetupForm
            setupTokenRequired={isSetupTokenRequired()}
            suggestedCurrency={suggestedCurrency((await headers()).get("accept-language"))}
          />
        </Card>
        <ChangeServerLink className="flex min-h-11 items-center justify-center gap-2 text-sm text-muted hover:text-foreground" />
      </PageShell>
    </main>
  );
}
