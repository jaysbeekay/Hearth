// #939 — while a member still has the temporary password an admin chose,
// only the change-password step is open to them.
import { describe, expect, it } from "vitest";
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
