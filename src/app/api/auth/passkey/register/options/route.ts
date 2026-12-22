import { NextResponse } from "next/server";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rateLimit";
import { confirmCurrentPassword } from "@/lib/confirmPassword";
import { PASSKEY_PASSWORD_REQUIRED, passkeyRegisterOptionsSchema } from "@/lib/validation/auth";
import { passkeyUnavailableReason, requestHost } from "@/lib/passkeyAuth";
import {
  parseTransports,
  SUPPORTED_ALGORITHM_IDS,
  webAuthnUserId,
} from "@/lib/passkeyCredential";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const unavailable = passkeyUnavailableReason(requestHost(request.headers));
  if (unavailable) {
    return NextResponse.json({ error: unavailable }, { status: 503 });
  }

  // Each challenge writes a row. Keyed by member, after the session check,
  // so signed-out requests can't use up the bucket passkey sign-in shares
  // (#708 review).
  const { headers } = await import("next/headers");
  const requestHeaders = await headers();
  const challengeThrottle = consumeRateLimit("passkeyChallenge", `user:${session.user.id}`);
  if (!challengeThrottle.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(challengeThrottle.retryAfterSeconds) } },
    );
  }

  // Only a challenge issued here can be verified (register/verify looks up
  // this user's registration challenges), so confirming the password here
  // gates the whole registration.
  const parsed = passkeyRegisterOptionsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: PASSKEY_PASSWORD_REQUIRED }, { status: 400 });
  }
  const confirmed = await confirmCurrentPassword(
    session.user.id,
    parsed.data.password,
    requestHeaders,
    "add a passkey",
  );
  if (!confirmed.ok) {
    return NextResponse.json(
      { error: confirmed.error },
      {
        status: confirmed.status,
        ...(confirmed.retryAfterSeconds
          ? { headers: { "Retry-After": String(confirmed.retryAfterSeconds) } }
          : {}),
      },
    );
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: session.user.id },
    include: { passkeys: { select: { credentialId: true, transports: true } } },
  });

  const rpId = new URL(env.appUrl).hostname;

  const options = await generateRegistrationOptions({
    rpName: "Hearth",
    rpID: rpId,
    userID: webAuthnUserId(user.id),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: "none",
    excludeCredentials: user.passkeys.map((pk) => ({
      id: pk.credentialId,
      transports: parseTransports(pk.transports),
    })),
    // Explicit, not 14.x's runtime default; see SUPPORTED_ALGORITHM_IDS.
    supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  await prisma.passkeyChallenge.upsert({
    where: { challenge: options.challenge },
    create: {
      userId: user.id,
      challenge: options.challenge,
      type: "registration",
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    },
    update: {},
  });

  return NextResponse.json(options);
}
