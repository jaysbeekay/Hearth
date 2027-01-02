import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { isSmtpConfigured } from "@/lib/appSettings";
import { isGithubOAuthConfigured } from "@/lib/env";
import { passkeyUnavailableReason, requestHost } from "@/lib/passkeyAuth";
import { LoginForm } from "@/components/LoginForm";
import { SignedOutCacheCleanup } from "@/components/SignedOutCacheCleanup";
import { safeCallbackPath } from "@/lib/callbackUrl";
import { ChangeServerLink } from "@/components/ChangeServerLink";
import { Card } from "@/components/ui/Card";
import { Banner } from "@/components/ui/Banner";
import { PageShell } from "@/components/ui/PageShell";
import { centeredPageClass } from "@/lib/ui";
import { BrandLockup } from "@/components/BrandMark";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ passwordChanged?: string; passkeysKept?: string; accountDeleted?: string; callbackUrl?: string }>;
}) {
  const { passwordChanged, passkeysKept, accountDeleted, callbackUrl } = await searchParams;
  const requestHeaders = await headers();
  // #341 — where to send the user once they're signed in: the page they were
  // bounced from by src/proxy.ts, reduced to a same-origin path.
  const destination = safeCallbackPath(
    callbackUrl,
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host"),
  );
  const userCount = await prisma.user.count();
  if (userCount === 0) {
    redirect("/setup");
  }

  const session = await auth();
  if (session?.user) {
    redirect(destination);
  }

  // #344 — only offer passkey sign-in when it can actually work: passkeys
  // need APP_URL (the WebAuthn relying-party ID) and at least one registered
  // credential. Otherwise the button opens a browser prompt that can only
  // fail with a confusing error. An APP_URL for another address counts as
  // missing (#628).
  const passkeysUsable = passkeyUnavailableReason(requestHost(requestHeaders)) === null;
  const [smtpConfigured, passkeyCount] = await Promise.all([
    isSmtpConfigured(),
    passkeysUsable ? prisma.passkeyCredential.count() : Promise.resolve(0),
  ]);

  return (
    <main className={centeredPageClass}>
      <PageShell width="auth">
        <div className="flex flex-col items-center gap-2 text-center">
          <BrandLockup />
          <h1 className="mt-4 text-2xl font-medium">Sign in to Hearth</h1>
        </div>
        {passwordChanged && (
          <Banner tone="plain" role="status">
            Password updated. Changing it signs out every device, so sign in again with your
            new password.
            {passkeysKept && " Your passkeys still work. You can review them under Settings, Passkeys."}
          </Banner>
        )}
        {accountDeleted && (
          <Banner tone="plain" role="status">
            Your account was deleted.
          </Banner>
        )}
        <SignedOutCacheCleanup />
        <Card>
          <LoginForm
            smtpConfigured={smtpConfigured}
            githubConfigured={isGithubOAuthConfigured()}
            passkeysAvailable={passkeyCount > 0}
            callbackUrl={destination}
          />
        </Card>
        <ChangeServerLink className="flex min-h-11 items-center justify-center gap-2 text-sm text-muted hover:text-foreground" />
      </PageShell>
    </main>
  );
}
