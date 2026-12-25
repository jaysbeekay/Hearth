import { describe, expect, it, vi } from "vitest";
import { leaveOnceOnOtherSession } from "@/lib/offlineSession";

// #927 — a sign-out can reach the other tabs more than once (every sign-in
// page load that finds nobody signed in tells them). A tab that reloaded on
// every message started a second reload that aborted the first.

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
