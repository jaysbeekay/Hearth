import { afterEach, describe, expect, it, vi } from "vitest";
import { clientAddress } from "@/lib/rateLimit";

// #708 — reached directly, a client writes its own X-Forwarded-For, so the
// header is only believed when TRUST_PROXY says a proxy sets it.
const headers = (init: Record<string, string>) => new Headers(init);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("clientAddress", () => {
  it("ignores forwarding headers when TRUST_PROXY isn't set", () => {
    vi.stubEnv("TRUST_PROXY", "");
    expect(clientAddress(headers({ "x-forwarded-for": "203.0.113.5" }))).toBe("unknown");
    expect(clientAddress(headers({ "x-real-ip": "203.0.113.5" }))).toBe("unknown");
  });

  it("ignores them for any value other than true", () => {
    vi.stubEnv("TRUST_PROXY", "1");
    expect(clientAddress(headers({ "x-forwarded-for": "203.0.113.5" }))).toBe("unknown");
  });

  it("uses the entry the trusted proxy added, not ones the client sent before it", () => {
    vi.stubEnv("TRUST_PROXY", "true");
    expect(clientAddress(headers({ "x-forwarded-for": "203.0.113.5" }))).toBe("203.0.113.5");
    expect(clientAddress(headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.5" }))).toBe("203.0.113.5");
    expect(clientAddress(headers({ "x-forwarded-for": "2001:db8::1 , 2001:db8::2 " }))).toBe("2001:db8::2");
  });

  it("doesn't believe X-Real-IP, which an appending proxy passes through from the client", () => {
    vi.stubEnv("TRUST_PROXY", "true");
    expect(clientAddress(headers({ "x-real-ip": "203.0.113.5" }))).toBe("unknown");
  });

  // #708 review: only an IP address counts as an address.
  it("falls back to unknown when the entry isn't an IP address", () => {
    vi.stubEnv("TRUST_PROXY", "true");
    expect(clientAddress(headers({ "x-forwarded-for": "203.0.113.5, x|1" }))).toBe("unknown");
    expect(clientAddress(headers({ "x-forwarded-for": "evil.example" }))).toBe("unknown");
  });

  it("falls back to unknown for a missing or empty header", () => {
    vi.stubEnv("TRUST_PROXY", "true");
    expect(clientAddress(headers({}))).toBe("unknown");
    expect(clientAddress(headers({ "x-forwarded-for": " , " }))).toBe("unknown");
  });
});
