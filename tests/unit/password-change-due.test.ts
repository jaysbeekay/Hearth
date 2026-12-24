// #939 — while a member still has the temporary password an admin chose,
// only the change-password step is open to them.
import { describe, expect, it } from "vitest";
import { authConfig } from "@/lib/auth.config";
import { passwordChangeGate, sessionUnlessPasswordChangeDue } from "@/lib/passwordChangeDue";

const due = { mustChangePassword: true };

describe("passwordChangeGate (#939)", () => {
  it("leaves a member with their own password alone", () => {
    for (const user of [{}, { mustChangePassword: false }, null, undefined]) {
      expect(passwordChangeGate("/dashboard", "GET", user)).toBe("allow");
      expect(passwordChangeGate("/api/sync", "POST", user)).toBe("allow");
    }
  });

  it("sends every page to the change-password step", () => {
    for (const path of ["/", "/dashboard", "/settings", "/settings/users", "/contracts/abc", "/change-passwordx"]) {
      expect(passwordChangeGate(path, "GET", due), path).toBe("redirect");
    }
  });

  it("refuses the API, and writes posted to any page", () => {
    for (const path of ["/api/sync", "/api/search", "/api/documents/abc", "/api/export/contracts"]) {
      expect(passwordChangeGate(path, "GET", due), path).toBe("refuse");
      expect(passwordChangeGate(path, "POST", due), path).toBe("refuse");
    }
    expect(passwordChangeGate("/dashboard", "POST", due)).toBe("refuse");
    expect(passwordChangeGate("/contracts/abc", "DELETE", due)).toBe("refuse");
  });

  it("keeps the change-password step and the signed-out pages open", () => {
    expect(passwordChangeGate("/change-password", "GET", due)).toBe("allow");
    expect(passwordChangeGate("/change-password", "POST", due)).toBe("allow");
    expect(passwordChangeGate("/login", "GET", due)).toBe("allow");
    expect(passwordChangeGate("/api/health", "GET", due)).toBe("allow");
  });
});

describe("sessionUnlessPasswordChangeDue (#939)", () => {
  it("drops the session while the temporary password is still in use", () => {
    expect(sessionUnlessPasswordChangeDue({ user: { id: "u1", mustChangePassword: true } })).toBeNull();
  });

  it("keeps every other session, and no session stays none", () => {
    const session: { user: { id: string; mustChangePassword?: boolean } } = { user: { id: "u1" } };
    expect(sessionUnlessPasswordChangeDue(session)).toBe(session);
    expect(sessionUnlessPasswordChangeDue(null)).toBeNull();
  });
});

// The proxy has no database: it sees the marker only as the token's claim,
// through this session callback (src/lib/auth.config.ts).
describe("from the token to the proxy's gate (#939)", () => {
  type SessionCallback = (args: { session: { user: object }; token: object }) => { user: { mustChangePassword?: boolean } };
  const userFor = (token: object) =>
    (authConfig.callbacks!.session as unknown as SessionCallback)({ session: { user: {} }, token }).user;

  it("carries the claim to session.user, which the gate then holds", () => {
    const user = userFor({ sub: "u1", role: "MEMBER", mustChangePassword: true });
    expect(user).toMatchObject({ id: "u1", role: "MEMBER", mustChangePassword: true });
    expect(passwordChangeGate("/dashboard", "GET", user)).toBe("redirect");
    expect(passwordChangeGate("/api/sync", "POST", user)).toBe("refuse");
  });

  it("leaves a token without the claim unmarked", () => {
    const user = userFor({ sub: "u1", role: "MEMBER" });
    expect(user.mustChangePassword).toBeUndefined();
    expect(passwordChangeGate("/dashboard", "GET", user)).toBe("allow");
  });

  it("doesn't read the marker from a claim named for something else", () => {
    expect(userFor({ sub: "u1", role: "MEMBER", mcp: true }).mustChangePassword).toBeUndefined();
  });
});
