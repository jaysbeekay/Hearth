import { afterEach, describe, expect, it, vi } from "vitest";
import * as OTPAuth from "otpauth";
import {
  buildTotpUri,
  consumeRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCodes,
  matchTotpStep,
  verifyTotpCode,
} from "@/lib/totp";

describe("TOTP and recovery codes", () => {
  const secret = "JBSWY3DPEHPK3PXP";

  it("builds a provisioning URI and verifies the current code", () => {
    const uri = buildTotpUri(secret, "user@example.com");
    expect(uri).toContain("otpauth://totp");
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, "000000")).toBe(false);
  });

  it("consumes recovery codes exactly once", async () => {
    const codes = generateRecoveryCodes();
    const hashes = await hashRecoveryCodes(codes);
    const remaining = await consumeRecoveryCode(codes[0], hashes);
    expect(remaining).not.toBeNull();
    await expect(consumeRecoveryCode(codes[0], remaining!)).resolves.toBeNull();
  });
});

describe("matchTotpStep (#708)", () => {
  const secret = "JBSWY3DPEHPK3PXP";
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  const NOW = new Date("2026-12-11T10:00:10Z").getTime();
  const STEP = Math.floor(NOW / 30_000);
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the code's own step, one either side of now", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    for (const delta of [-1, 0, 1]) {
      expect(matchTotpStep(secret, totp.generate({ timestamp: NOW + delta * 30_000 }))).toBe(STEP + delta);
    }
    expect(matchTotpStep(secret, totp.generate({ timestamp: NOW + 60_000 }))).toBeNull();
  });

  it("refuses codes from the given step or earlier", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    expect(matchTotpStep(secret, totp.generate({ timestamp: NOW }), STEP)).toBeNull();
    expect(matchTotpStep(secret, totp.generate({ timestamp: NOW + 30_000 }), STEP)).toBe(STEP + 1);
  });
});
