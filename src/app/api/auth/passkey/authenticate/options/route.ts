import { NextResponse } from "next/server";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { clientAddress, consumeRateLimit, passkeyChallengeLimit } from "@/lib/rateLimit";
import {
  PASSKEY_CHALLENGE_COOKIE,
  passkeyChallengeCookieOptions,
  passkeyUnavailableReason,
  requestHost,
} from "@/lib/passkeyAuth";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export async function POST(request: Request) {
  const unavailable = passkeyUnavailableReason(requestHost(request.headers));
  if (unavailable) {
    return NextResponse.json({ error: unavailable }, { status: 503 });
  }
  // Each challenge writes a row; unauthenticated issuance is the one that
  // needs a bound, so key it by client address. Without a known address
  // every client shares one, so a higher shared cap applies (#708).
  const { headers } = await import("next/headers");
  const address = clientAddress(await headers());
  const challengeThrottle = consumeRateLimit(passkeyChallengeLimit(address), address);
  if (!challengeThrottle.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(challengeThrottle.retryAfterSeconds) } },
    );
  }

  const rpId = new URL(env.appUrl).hostname;

  const options = await generateAuthenticationOptions({
    rpID: rpId,
    userVerification: "preferred",
    // no allowCredentials — discoverable credential / passkey flow
  });

  await prisma.passkeyChallenge.create({
    data: {
      userId: null,
      challenge: options.challenge,
      type: "authentication",
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    },
  });

  // Binds this challenge to this browser (see PASSKEY_CHALLENGE_COOKIE).
  const response = NextResponse.json(options);
  response.cookies.set(PASSKEY_CHALLENGE_COOKIE, options.challenge, passkeyChallengeCookieOptions());
  return response;
}
