// #1114: editing a record that is still queued keeps what its scan left to
// review, unless the edit scans again.
import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";

const owner = { userId: "alice", canWrite: true };
vi.mock("@/lib/offlineOwner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/offlineOwner")>()),
  getOfflineOwner: () => owner,
}));

const { enqueueOperation, getOperationById, updateOperationFormValues } = await import("@/lib/offlineQueue");

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
});

const LATER = { extractionUsed: "1", confirmExtraction: "0", extractionReviewFields: '[{"fieldName":"title"}]' };

async function queue(values: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  const id = await enqueueOperation({ label: "Add contract", entity: "contract", operation: "create" }, form);
  if (!id) throw new Error("not queued");
  return id;
}
const valuesOf = async (id: string) => (await getOperationById(id))?.formValues;

it("keeps a scan saved for later review when the edit had no scan", async () => {
  const id = await queue({ title: "Power", ...LATER });
  await updateOperationFormValues(id, { title: "Power and gas", extractionUsed: "0" });
  expect(await valuesOf(id)).toEqual({ title: "Power and gas", ...LATER });
});

it("takes the edit's own scan over the earlier one", async () => {
  const id = await queue({ title: "Power", ...LATER });
  const edited = { title: "Gas", extractionUsed: "1", confirmExtraction: "1", extractionReviewFields: "[]" };
  await updateOperationFormValues(id, edited);
  expect(await valuesOf(id)).toEqual(edited);
});

it("adds nothing to a record that was never scanned", async () => {
  const id = await queue({ title: "Power", extractionUsed: "0" });
  await updateOperationFormValues(id, { title: "Gas", extractionUsed: "0" });
  expect(await valuesOf(id)).toEqual({ title: "Gas", extractionUsed: "0" });
});
