/**
 * The confirmation shown before a Contract is marked cancelled, or active
 * again, shared by the dashboard's Due row and the contract's own page.
 * #938: the dismiss button names what staying put means ("Keep contract"),
 * not "Cancel", which reads as the action itself here; and the toast says
 * what changed rather than ConfirmForm's default "Removed.".
 * #997: neither change deletes anything, so the confirm button is the
 * primary one rather than the red one.
 */
export function contractStatusConfirm(cancelled: boolean) {
  return cancelled
    ? {
        confirmText: "Mark this contract as active again?",
        actionLabel: "Mark as active",
        dismissLabel: "Keep cancelled",
        successMessage: "Contract reactivated.",
        confirmVariant: "primary" as const,
      }
    : {
        confirmText:
          "Mark this contract as cancelled? This only changes its status. It won't delete the contract or its documents.",
        actionLabel: "Mark as cancelled",
        dismissLabel: "Keep contract",
        successMessage: "Contract cancelled.",
        confirmVariant: "primary" as const,
      };
}
