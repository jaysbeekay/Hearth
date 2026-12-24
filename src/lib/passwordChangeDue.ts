import { isPublicPath } from "@/lib/auth.config";

// #939 — a member whose password an admin chose ("Temporary password") can
// reach nothing but this step until they have set their own. Two callers:
// src/proxy.ts sends their page requests here and refuses the rest, and
// auth() in src/lib/auth.ts gives them no session anywhere else.
export const CHANGE_PASSWORD_PATH = "/change-password";

type MaybeDue = { mustChangePassword?: boolean } | null | undefined;

/**
 * What the proxy does with a request from this member: "redirect" sends a
 * page view to the change-password step; "refuse" is for the API and for
 * anything that isn't a plain page view (a redirected POST would be sent
 * again, body and all, to the step's own address).
 */
export function passwordChangeGate(
  pathname: string,
  method: string,
  user: MaybeDue,
): "allow" | "redirect" | "refuse" {
  if (!user?.mustChangePassword) return "allow";
  if (pathname === CHANGE_PASSWORD_PATH || isPublicPath(pathname)) return "allow";
  const isPageView = (method === "GET" || method === "HEAD") && !pathname.startsWith("/api/");
  return isPageView ? "redirect" : "refuse";
}

/** The session, or null while its member still has a temporary password. */
export function sessionUnlessPasswordChangeDue<S extends { user?: MaybeDue }>(session: S | null): S | null {
  return session?.user?.mustChangePassword ? null : session;
}
