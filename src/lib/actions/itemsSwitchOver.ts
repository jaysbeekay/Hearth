"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { switchOverToItems, SwitchOverRefusedError } from "@/lib/items/switchOver";

export type MoveToItemsState = {
  error?: string;
  /** The form field `error` belongs to; shown under that field. */
  field?: string;
  /** Every reason the move stopped, for the admin to work through. */
  problems?: string[];
  success?: string;
} | null;

/**
 * #380: the admin's button for the switch-over. It can't be undone from
 * inside Hearth, so it asks for a backup to be confirmed first.
 */
export async function moveToItems(_prevState: MoveToItemsState, formData: FormData): Promise<MoveToItemsState> {
  const session = await auth();
  if (session?.user.role !== "ADMIN") return { error: "Only admins can move the household's records." };
  if (formData.get("backupConfirmed") !== "on") {
    return { error: "Confirm that you have a backup first. The move can't be undone from inside Hearth." };
  }
  const accepted = String(formData.get("acceptMissingFiles") ?? "").trim();
  if (accepted !== "" && !/^\d{1,6}$/.test(accepted)) return { error: "Enter the number of missing files as a whole number.", field: "acceptMissingFiles" };

  try {
    const result = await switchOverToItems({ acceptMissingFiles: accepted === "" ? 0 : Number(accepted) });
    revalidatePath("/", "layout");
    if (!result.switched) return { success: "Your records have already moved to items." };
    return { success: "Done. Warranties and inventory are now one list of items." };
  } catch (error) {
    if (error instanceof SwitchOverRefusedError) {
      return { error: "Nothing was changed. The move stopped because:", problems: error.problems };
    }
    console.error("Move to items failed", error instanceof Error ? error.message : error);
    return { error: "Nothing was changed. The move failed; check the server logs, then try again." };
  }
}
