import { cache } from "react";
import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { prisma } from "@/lib/prisma";
import { env, isGithubOAuthConfigured } from "@/lib/env";
import { authConfig } from "@/lib/auth.config";
import type { Role } from "@/generated/prisma/enums";
import { credentialsProviderOptions } from "@/lib/credentialsAuth";
import { authorizePasskey, challengeFromCookieHeader } from "@/lib/passkeyAuth";
import { sessionUnlessPasswordChangeDue } from "@/lib/passwordChangeDue";
import { endSessionOfToken, liveSessionUser } from "@/lib/sessionRevocation";

// #939 — "must change password", carried in the token so src/proxy.ts (which
// can't read the database) can send the member to /change-password.
function stampPasswordChangeDue(token: { mustChangePassword?: boolean }, due: boolean | undefined) {
  if (due) token.mustChangePassword = true;
  else delete token.mustChangePassword;
}

const nextAuth = NextAuth({
  ...authConfig,
  providers: [
    Credentials(credentialsProviderOptions),

    Credentials({
      id: "passkey",
      credentials: {
        credentialId: {},
        assertionJSON: {},
        challenge: {},
      },
      authorize: (credentials, request) =>
        authorizePasskey(credentials, challengeFromCookieHeader(request?.headers?.get("cookie"))),
    }),

    ...(isGithubOAuthConfigured()
      ? [GitHub({ clientId: env.github.clientId, clientSecret: env.github.clientSecret })]
      : []),
  ],
  events: {
    // #1013 — logout() in src/lib/actions/auth.ts ends the session itself,
    // where a failure can be shown. This covers NextAuth's own sign-out
    // route, which swallows a failure here and clears the cookie regardless.
    signOut: (message) => endSessionOfToken("token" in message ? message.token : null),
  },
  callbacks: {
    ...authConfig.callbacks,
    // Revalidates the session against the database on every read (#168).
    //
    // authConfig's own jwt callback only stamps the role at sign-in, so a JWT
    // kept saying ADMIN after a demotion, and stayed valid after the account
    // was deleted, for the token's whole lifetime. This override lives in
    // auth.ts rather than auth.config.ts because auth.config.ts is also loaded
    // by src/proxy.ts on the edge runtime, where Prisma can't run. That split
    // is safe: the proxy only answers "is there a session at all", while every
    // page and server action calls auth() from here, which is what actually
    // gates data.
    jwt: async ({ token, user }) => {
      const appToken = token as typeof token & {
        role?: Role;
        sub?: string;
        sv?: number;
        sid?: string;
        mustChangePassword?: boolean;
      };

      if (user) {
        appToken.role = user.role;
        const fresh = await prisma.user.findUnique({
          where: { id: user.id },
          select: { sessionVersion: true, mustChangePassword: true },
        });
        appToken.sv = fresh?.sessionVersion ?? 0;
        // #1013 — names this sign-in, so signing out can end it alone.
        appToken.sid = crypto.randomUUID();
        stampPasswordChangeDue(appToken, fresh?.mustChangePassword);
        return appToken;
      }

      // Account deleted, the session was explicitly invalidated by a
      // password or role change, or it was signed out (#1013). Returning
      // null drops the session.
      const current = await liveSessionUser(appToken);
      if (!current) return null;

      // Pick up role changes that didn't warrant invalidation.
      appToken.role = current.role;
      stampPasswordChangeDue(appToken, current.mustChangePassword);
      return appToken;
    },
    // Sign-up is invite-only (every User row is admin-created with a
    // password/placeholder hash already set) — an OAuth sign-in must match
    // an existing user's verified email rather than auto-creating one.
    signIn: async ({ user, account }) => {
      if (!account || account.provider === "credentials" || account.provider === "passkey") {
        return true;
      }

      const email = user.email;
      if (!email) return false;

      const existing = await prisma.user.findUnique({
        where: { email: email.toLowerCase().trim() },
      });
      if (!existing) return false;

      user.id = existing.id;
      user.role = existing.role;
      return true;
    },
  },
});

export const { handlers, signIn, signOut } = nextAuth;

/**
 * The session even while a password change is due (#939). Only for the
 * change-password step itself and signing out; everything else uses auth().
 */
export const authIncludingPasswordChangeDue = cache(async (): Promise<Session | null> => nextAuth.auth());

/**
 * The signed-in session, or null. Memoised per server render with React's
 * cache(), so the (app) layout and the page it wraps share one lookup (and
 * one jwt-callback database read) per request instead of one each (#400).
 * Outside a render (server actions, route handlers) cache() doesn't
 * memoise, so each call still sees the current cookie. Only the no-argument
 * form is exported: src/proxy.ts builds its own middleware auth from
 * auth.config.ts.
 *
 * #939 — gives no session while the member still has a temporary password
 * an admin chose, so every page, action and API route treats them as signed
 * out until they have set their own.
 */
export const auth = cache(async (): Promise<Session | null> =>
  sessionUnlessPasswordChangeDue(await authIncludingPasswordChangeDue()),
);
