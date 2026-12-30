import { hasWarrantySection } from "@/lib/formMappers";
import { fullFormUpdate } from "@/lib/validation/fullFormUpdate";
import { itemBaseSchema, type ItemInput } from "@/lib/validation/item";

/**
 * The Item edit form's submission as a patch, for the online action and for
 * the same form replayed from the offline queue (#380). A form with no
 * Warranty section leaves the Warranty as it is: the three switches the
 * schema defaulted to false are not part of what it sent. The same goes for
 * the currency, which the mapper fills in when the form sent none.
 */
export function itemFormPatch(data: ItemInput, formData: FormData) {
  const { hasWarranty, warrantyRegistered, warrantyExtended, currency, ...rest } = fullFormUpdate(itemBaseSchema, data, formData);
  return {
    ...rest,
    ...(formData.get("currency") ? { currency } : {}),
    ...(hasWarrantySection(formData) ? { hasWarranty, warrantyRegistered, warrantyExtended } : {}),
  };
}
