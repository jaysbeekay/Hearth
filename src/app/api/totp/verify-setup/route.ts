import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isEncryptionConfigured } from "@/lib/env";
import { encryptSecret } from "@/lib/crypto";
import { confirmCurrentPassword } from "@/lib/confirmPassword";
import { TOTP_PASSWORD_REQUIRED, totpVerifySetupSchema } from "@/lib/validation/auth";
import { matchTotpStep, generateRecoveryCodes, hashRecoveryCodes } from "@/lib/totp";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isEncryptionConfigured()) {
    return NextResponse.json({ error: "Encryption is not configured." }, { status: 400 });
  }

  const parsed = totpVerifySetupSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const passwordIssue = parsed.error.issues.some((issue) => issue.path[0] === "password");
    return NextResponse.json(
      { error: passwordIssue ? TOTP_PASSWORD_REQUIRED : "Missing secret or code." },
      { status: 400 },
    );
  }
  const { secret, code, password } = parsed.data;

  // #708: replacing the secret of an enabled authenticator would lock the
  // member out of their own second factor. Turn it off first (which asks for
  // the password), as /api/totp/setup already requires.
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { totpEnabled: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (user.totpEnabled) {
    return NextResponse.json(
      { error: "Two-factor authentication is already enabled." },
      { status: 409 },
    );
  }

  const step = matchTotpStep(secret, code);
  if (step === null) {
    return NextResponse.json({ error: "Invalid code. Check your authenticator app and try again." }, { status: 400 });
  }

  // #708: a session alone mustn't be enough to put a second factor on the
  // account, or whoever holds the session could lock the member out.
  const confirmation = await confirmCurrentPassword(
    session.user.id,
    password,
    request.headers,
    "turn on two-factor authentication",
  );
  if (!confirmation.ok) {
    return NextResponse.json(
      { error: confirmation.error },
      {
        status: confirmation.status,
        headers: confirmation.retryAfterSeconds
          ? { "Retry-After": String(confirmation.retryAfterSeconds) }
          : undefined,
      },
    );
  }

  const recoveryCodes = generateRecoveryCodes();
  const hashedCodesJson = await hashRecoveryCodes(recoveryCodes);

  // Conditional on two-factor still being off, so two requests in flight
  // together can't both pass the check above and overwrite each other.
  const { count } = await prisma.user.updateMany({
    where: { id: session.user.id, totpEnabled: false },
    data: {
      totpSecret: encryptSecret(secret),
      totpEnabled: true,
      // #708: the code just typed can't then be used to sign in.
      totpLastUsedStep: step,
      totpRecoveryCodes: encryptSecret(hashedCodesJson),
    },
  });
  if (count === 0) {
    return NextResponse.json(
      { error: "Two-factor authentication is already enabled." },
      { status: 409 },
    );
  }

  return NextResponse.json({ recoveryCodes });
}
