import { describe, expect, it, vi } from "vitest";
import { leaveOnceOnOtherSession } from "@/lib/offlineSession";

// #927 — a sign-out reaches the other tabs more than once: the sign-in page
// loads twice (the server action's redirect, then a full page load), and
// each load tells the other tabs. A tab that reloaded on every message
// started a second reload that aborted the first.

describe("leaving a tab when another tab's session changes", () => {
  it("leaves once, however many sign-outs arrive", () => {
    const leave = vi.fn();
    const onMessage = leaveOnceOnOtherSession("alice", leave);
    onMessage({ type: "signed-out" });
    onMessage({ type: "signed-out" });
    onMessage({ type: "signed-in", userId: "bob" });
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("stays when the same user signs in elsewhere", () => {
    const leave = vi.fn();
    const onMessage = leaveOnceOnOtherSession("alice", leave);
    onMessage({ type: "signed-in", userId: "alice" });
    expect(leave).not.toHaveBeenCalled();
    onMessage({ type: "signed-in", userId: "bob" });
    expect(leave).toHaveBeenCalledTimes(1);
  });
});
