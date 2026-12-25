import { describe, expect, it } from "vitest";
import { contractStatusConfirm } from "@/lib/contractStatusConfirm";

// #938: the confirmation that marks a Contract cancelled must not offer
// "Cancel" as its way out, and must not toast the generic "Removed.".
describe("contractStatusConfirm", () => {
  it("dismisses a cancel with Keep contract and says the contract was cancelled", () => {
    expect(contractStatusConfirm(false)).toMatchObject({
      actionLabel: "Mark as cancelled",
      dismissLabel: "Keep contract",
      successMessage: "Contract cancelled.",
    });
  });

  it("dismisses a reactivation with Keep cancelled and says it was reactivated", () => {
    expect(contractStatusConfirm(true)).toMatchObject({
      actionLabel: "Mark as active",
      dismissLabel: "Keep cancelled",
      successMessage: "Contract reactivated.",
    });
  });

  // #997: marking a contract active again deletes nothing, so its confirm
  // button is the primary one, not the red one a delete gets.
  it("confirms a reactivation with the primary button", () => {
    expect(contractStatusConfirm(true).confirmVariant).toBe("primary");
  });

  it("never offers a bare Cancel beside a cancel action", () => {
    for (const cancelled of [false, true]) {
      expect(contractStatusConfirm(cancelled).dismissLabel).not.toBe("Cancel");
    }
  });
});
