// #1171: a file chosen while editing a record that hasn't synced is staged
// with it.
import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";

const session = { owner: { userId: "alice", canWrite: true } };
vi.mock("@/lib/offlineOwner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/offlineOwner")>()),
  getOfflineOwner: () => session.owner,
}));

const { enqueueOperation, getFilesForOp, getOperationById, updateQueuedForm } = await import("@/lib/offlineQueue");

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  session.owner = { userId: "alice", canWrite: true };
});

function form(description: string, files: Record<string, string> = {}) {
  const data = new FormData();
  data.append("description", description);
  for (const [field, name] of Object.entries(files)) data.append(field, new File([name], name, { type: "application/pdf" }));
  return data;
}
async function queue(files?: Record<string, string>) {
  const id = await enqueueOperation({ label: "Add warranty", entity: "product", operation: "create" }, form("Kettle", files));
  if (!id) throw new Error("not queued");
  return id;
}
const staged = async (id: string) =>
  Object.fromEntries((await getFilesForOp(id)).map(({ fieldName, filename }) => [fieldName, filename]));

it("stages a file added in the edit", async () => {
  const id = await queue();
  await updateQueuedForm(id, form("Kettle, red", { invoiceFile: "invoice.pdf" }));
  expect((await getOperationById(id))?.formValues).toEqual({ description: "Kettle, red" });
  expect(await staged(id)).toEqual({ invoiceFile: "invoice.pdf" });
});

it("replaces the file of the same field and keeps the other", async () => {
  const id = await queue({ invoiceFile: "old.pdf", photoFile: "photo.pdf" });
  await updateQueuedForm(id, form("Kettle", { invoiceFile: "new.pdf" }));
  expect(await staged(id)).toEqual({ invoiceFile: "new.pdf", photoFile: "photo.pdf" });
});

it("keeps the staged files when the edit chose none", async () => {
  const id = await queue({ invoiceFile: "invoice.pdf" });
  const edit = form("Kettle, red");
  // What a browser sends for a file field left empty.
  edit.append("invoiceFile", new File([], ""));
  await updateQueuedForm(id, edit);
  expect(await staged(id)).toEqual({ invoiceFile: "invoice.pdf" });
});

it("stages nothing on another member's change", async () => {
  const id = await queue();
  session.owner = { userId: "bob", canWrite: true };
  await updateQueuedForm(id, form("Taken", { invoiceFile: "bob.pdf" }));
  session.owner = { userId: "alice", canWrite: true };
  expect((await getOperationById(id))?.formValues).toEqual({ description: "Kettle" });
  expect(await staged(id)).toEqual({});
});

// The banner counts the waiting files when it hears of a change.
it("says a waiting change was edited, once it is saved", async () => {
  const id = await queue();
  const edited = new Promise((resolve) => {
    window.addEventListener("offline-edited", () => resolve(staged(id)), { once: true });
  });
  await updateQueuedForm(id, form("Kettle", { invoiceFile: "invoice.pdf" }));
  expect(await edited).toEqual({ invoiceFile: "invoice.pdf" });
});
