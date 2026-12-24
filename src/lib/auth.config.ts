import type { NextAuthConfig } from "next-auth";
import type { Role } from "@/generated/prisma/enums";

declare module "next-auth" {
  interface User {
    role?: Role;
  }
  interface Session {
    user: {
      id: string;
      role: Role;
      /** #939 — an admin chose this password; the (app) layout sends them to /change-password. */
      mustChangePassword?: boolean;
      name?: string | null;
      email?: string | null;
    };
  }
}

// `next-auth/jwt`'s package exports map isn't resolvable by TS's ambient
// `declare module` augmentation lookup, so the JWT token is narrowed with a
// local type instead of global augmentation.
type AppJwt = { role?: Role; sub?: string; mustChangePassword?: boolean };

const PUBLIC_PATHS = [
  "/login",
  "/setup",
  "/forgot-password",
  "/reset-password",
  "/accept-invitation",
  "/api/cron",
  "/api/mcp",
  // Health check for managed hosts and uptime monitors (#477). Returns only
  // {"status":"ok"|"unavailable"}, nothing about the household.
  "/api/health",
  // Authenticated by its own query-string token, not a session — a calendar
  // client has no cookies. Without this the feed 307s to /login, which also
  // copied the token into the login URL.
  "/api/ical",
  // #374 — a shared Document's link carries its own token (a path segment);
  // the recipient has no session.
  "/api/share",
];

// Shared by the `authorized` callback below and by src/proxy.ts, which has to
// make the same allow/deny decision itself — NextAuth skips its own redirect
// once a handler is supplied, and the proxy supplies one so it can attach
// security headers. One list, two callers.
//
// Exact path or a sub-path of it, never a bare string prefix: "/setup" covers
// "/setup" and "/setup/…" but not "/setupx", and "/api/health" doesn't make
// a future "/api/health-admin" public by accident (#477). The token pages
// keep working because their token is a path segment
// (/reset-password/[token], /accept-invitation/[token]).
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * #939 — the only pages a member may open while an admin-chosen password is
 * still theirs (public paths and /api/auth stay reachable as well). Shared by
 * src/proxy.ts, which refuses everything else, and the (app) layout.
 */
export const CHANGE_PASSWORD_PATH = "/change-password";

export function isAllowedWhilePasswordMustChange(pathname: string): boolean {
  return pathname === CHANGE_PASSWORD_PATH || isPublicPath(pathname) || pathname.startsWith("/api/auth/");
}

export const authConfig: NextAuthConfig = {
  trustHost: true,
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    authorized: ({ auth: session, request }) => {
      if (isPublicPath(request.nextUrl.pathname)) return true;
      return Boolean(session?.user);
    },
    jwt: ({ token, user }) => {
      const appToken = token as typeof token & AppJwt;
      if (user) appToken.role = user.role;
      return appToken;
    },
    session: ({ session, token }) => {
      const appToken = token as typeof token & AppJwt;
      if (appToken.sub) session.user.id = appToken.sub;
      if (appToken.role) session.user.role = appToken.role;
      session.user.mustChangePassword = appToken.mustChangePassword === true;
      return session;
    },
  },
};
