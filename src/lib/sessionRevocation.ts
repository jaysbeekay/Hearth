import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { Role } from "@/generated/prisma/enums";

// #1013 — signing out ends that one session on the server. Sessions are
// JWTs, so "ending" one means recording its id (`sid`, stamped at sign-in by
// the jwt callback in src/lib/auth.ts) and refusing it from then on. The
// member's other sessions carry other ids and are left alone.

type SessionToken = { sub?: string; sv?: number; sid?: string };

/**
 * The account behind a session token, or null once the token must stop being
 * trusted: the account is gone, its sessionVersion has moved (password or
 * role change), or this session was signed out.
 */
export async function liveSessionUser(
  token: SessionToken,
): Promise<{ role: Role; mustChangePassword: boolean } | null> {
  if (!token.sub) return null;

  const current = await prisma.user.findUnique({
    where: { id: token.sub },
    select: {
      role: true,
      sessionVersion: true,
      mustChangePassword: true,
      // "" matches no row: a token from before sessions had an id.
      revokedSessions: { where: { sid: token.sid ?? "" }, select: { sid: true } },
    },
  });

  if (!current || current.sessionVersion !== (token.sv ?? 0)) return null;
  if (current.revokedSessions.length > 0) return null;
  return { role: current.role, mustChangePassword: current.mustChangePassword };
}

/**
 * Ends one session. A session from before sessions had an id can't be named,
 * so it is ended the only way there is: by moving the account's
 * sessionVersion, which signs the member out everywhere, once.
 *
 * An account that is gone has no session left to end: liveSessionUser already
 * refuses its tokens. Deleting your own account signs out after the row is
 * removed, and that sign-out used to fail here on the foreign key (#1023).
 */
export async function endSession(userId: string, sessionId: string | undefined): Promise<void> {
  if (!sessionId) {
    await prisma.user.updateMany({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
    return;
  }
  try {
    await prisma.revokedSession.upsert({
      where: { sid: sessionId },
      create: { sid: sessionId, userId },
      update: {},
    });
  } catch (error) {
    if (isMissingAccount(error)) return;
    throw error;
  }
}

/** The only foreign key on a revoked session is its account. */
function isMissingAccount(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";
}

/**
 * For NextAuth's own sign-out route (POST /api/auth/signout), which the app
 * doesn't use but which is there: ends the session its cookie named. That
 * route hands over the cookie's token unchecked, so a token with no id moves
 * sessionVersion only while it is still the live one: a token a password
 * change already ended can't sign the member out everywhere. It is also why
 * the second call logout() causes, through signOut(), changes nothing.
 */
export async function endSessionOfToken(token: SessionToken | null | undefined): Promise<void> {
  if (!token?.sub) return;
  if (token.sid) return endSession(token.sub, token.sid);
  await prisma.user.updateMany({
    where: { id: token.sub, sessionVersion: token.sv ?? 0 },
    data: { sessionVersion: { increment: 1 } },
  });
}
