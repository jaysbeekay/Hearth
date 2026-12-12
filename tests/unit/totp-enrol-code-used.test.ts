import bcrypt from "bcryptjs";
import * as OTPAuth from "otpauth";
import { describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { auth } from "@/lib/auth";

// #708 — the code typed to turn two-factor on can't then sign in.
vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});
vi.mock("next-auth", async () => import("@auth/core/errors"));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
const { POST } = await import("@/app/api/totp/verify-setup/route");
const { authorizeCredentials } = await import("@/lib/credentialsAuth");

const db = setupTestDb();

describe("turning on two-factor (#708)", () => {
  it("marks the code it was confirmed with as used", async () => {
    const PASSWORD = "the-members-password-1";
    const user = await createTestUser();
    await db.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(PASSWORD, 4) },
    });
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id }, expires: "" } as never);
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

    const res = await POST(
      new Request("http://localhost/api/totp/verify-setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret, code, password: PASSWORD }),
      }) as never,
    );
    expect(res.status).toBe(200);

    await expect(
      authorizeCredentials({ email: user.email, password: PASSWORD, totpCode: code }, new Headers()),
    ).rejects.toMatchObject({ code: "invalid_totp" });
  });
});
