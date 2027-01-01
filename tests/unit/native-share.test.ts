import { beforeEach, describe, expect, it, vi } from "vitest";

// #1112 — connected mode: the phone app hands the server's page the file
// another app sent to Hearth, and the page uploads it to the Inbox. The
// native plugin is mocked.

type Shared = { id?: string; name?: string; mimeType?: string; data?: string; error?: string };

let available = true;
let waiting: Shared = {};
const listeners: (() => void)[] = [];
const removeListener = vi.fn(async () => {});
const plugin = {
  pending: vi.fn<() => Promise<Shared>>(async () => waiting),
  // Like the app: an id forgets only that file.
  clear: vi.fn<(options: { id?: string }) => Promise<void>>(async ({ id }) => {
    if (!id || id === waiting.id) waiting = {};
  }),
  addListener: vi.fn(async (_event: string, listener: () => void) => {
    listeners.push(listener);
    return { remove: removeListener };
  }),
};

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => available && name === "HearthShare" },
  registerPlugin: () => plugin,
}));

const { sharedFilesAvailable, takeSharedFile, takeSharedFiles, watchSharedFiles } = await import("@/lib/nativeShare");

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const pdf: Shared = { id: "a1", name: "warranty.pdf", mimeType: "application/pdf", data: btoa("%PDF-1.4 test") };
const saved = vi.fn<(form: FormData) => Promise<{ error?: string; href?: string }>>(async () => ({ href: "/documents/inbox" }));

beforeEach(() => {
  available = true;
  waiting = { ...pdf };
  store.clear();
  listeners.length = 0;
  vi.clearAllMocks();
});


describe("a file sent to Hearth in connected mode", () => {
  it("is uploaded with its name, type and bytes, then cleared from the phone", async () => {
    const outcome = await takeSharedFile(saved, true);
    expect(outcome).toEqual({ kind: "added", message: "warranty.pdf added to the Inbox.", href: "/documents/inbox" });
    const file = saved.mock.calls[0][0].get("file") as File;
    expect(file.name).toBe("warranty.pdf");
    expect(file.type).toBe("application/pdf");
    expect(await file.text()).toBe("%PDF-1.4 test");
    expect(plugin.clear).toHaveBeenCalledWith({ id: "a1" });
  });

  it("does nothing when no file is waiting, or outside a phone app that has the plugin", async () => {
    waiting = {};
    expect(await takeSharedFile(saved, true)).toEqual({ kind: "none" });
    waiting = { ...pdf };
    available = false;
    expect(sharedFilesAvailable()).toBe(false);
    expect(await takeSharedFile(saved, true)).toEqual({ kind: "none" });
    expect(plugin.pending).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
  });

  it("keeps the file on the phone when the upload gets no answer, and adds it on the next try", async () => {
    const offline = vi.fn(async () => {
      throw new Error("Failed to fetch");
    });
    expect(await takeSharedFile(offline, true)).toMatchObject({
      kind: "kept",
      message: "warranty.pdf couldn't be uploaded. Hearth will try again when it next opens.",
    });
    expect(plugin.clear).not.toHaveBeenCalled();
    expect((await takeSharedFile(saved, true)).kind).toBe("added");
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("clears a file the server refused and says why", async () => {
    const refused = vi.fn(async () => ({ error: "Unsupported file type." }));
    expect(await takeSharedFile(refused, true)).toEqual({ kind: "refused", message: "warranty.pdf wasn't added. Unsupported file type." });
    expect(plugin.clear).toHaveBeenCalledWith({ id: "a1" });
  });

  it("doesn't upload for a member with read-only access, and doesn't keep the file", async () => {
    expect(await takeSharedFile(saved, false)).toEqual({
      kind: "refused",
      message: "Your account has read-only access, so warranty.pdf wasn't added.",
    });
    expect(saved).not.toHaveBeenCalled();
    expect(plugin.clear).toHaveBeenCalledWith({ id: "a1" });
  });

  it.each([
    ["too-large", "That file is too large (15MB max). Nothing was added."],
    ["unreadable", "Hearth couldn't read the file that was sent to it. Nothing was added."],
  ])("reports a file the phone couldn't keep (%s)", async (error, message) => {
    waiting = { id: "b2", error };
    expect(await takeSharedFile(saved, true)).toEqual({ kind: "refused", message });
    expect(saved).not.toHaveBeenCalled();
    expect(plugin.clear).toHaveBeenCalledWith({ id: "b2" });
  });

  it.each([["", "empty"], ["not base64!", "broken"]])("refuses %j bytes (%s) without uploading", async (data) => {
    waiting = { ...pdf, data };
    expect((await takeSharedFile(saved, true)).kind).toBe("refused");
    expect(saved).not.toHaveBeenCalled();
    expect(plugin.clear).toHaveBeenCalledWith({ id: "a1" });
  });

  it("doesn't upload a file twice when the phone failed to clear it", async () => {
    plugin.clear.mockRejectedValueOnce(new Error("busy"));
    expect((await takeSharedFile(saved, true)).kind).toBe("added");
    expect(waiting.id).toBe("a1");
    expect(await takeSharedFile(saved, true)).toEqual({ kind: "none" });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(waiting).toEqual({});
  });

  // An upload that never works (a proxy's size limit, a full disk) would
  // otherwise be tried on every return to the app, with no way out.
  it("lets the member discard a file that couldn't be uploaded", async () => {
    const outcome = await takeSharedFile(async () => {
      throw new Error("413");
    }, true);
    if (outcome.kind !== "kept") throw new Error(outcome.kind);
    await outcome.discard();
    expect(plugin.clear).toHaveBeenCalledWith({ id: "a1" });
    expect(await takeSharedFile(saved, true)).toEqual({ kind: "none" });
    expect(saved).not.toHaveBeenCalled();
  });

  it("reports a file the phone had already dropped as unreadable, which comes without an id", async () => {
    waiting = { id: "", error: "unreadable" };
    expect(await takeSharedFile(saved, true)).toEqual({
      kind: "refused",
      message: "Hearth couldn't read the file that was sent to it. Nothing was added.",
    });
    expect(plugin.clear).not.toHaveBeenCalled();
  });

  it("still gives the server's reason when the phone fails to clear a refused file", async () => {
    plugin.clear.mockRejectedValueOnce(new Error("busy"));
    expect(await takeSharedFile(async () => ({ error: "File is too large (15MB max)." }), true)).toEqual({
      kind: "refused",
      message: "warranty.pdf wasn't added. File is too large (15MB max).",
    });
  });
});

describe("taking files one at a time", () => {
  const kinds = (report: ReturnType<typeof vi.fn>) => report.mock.calls.map(([outcome]) => outcome.kind);

  it("uploads once when asked twice at the same moment", async () => {
    const report = vi.fn();
    await Promise.all([takeSharedFiles(saved, true, report), takeSharedFiles(saved, true, report)]);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(kinds(report)).toEqual(["added"]);
  });

  it("takes a file that arrived while another was uploading", async () => {
    const report = vi.fn();
    let release = () => {};
    const slow = vi.fn<(form: FormData) => Promise<{ href?: string }>>(
      () => new Promise((resolve) => (release = () => resolve({ href: "/documents/inbox" }))),
    );
    const first = takeSharedFiles(slow, true, report);
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    waiting = { ...pdf, id: "c3", name: "receipt.pdf" };
    await takeSharedFiles(slow, true, report);
    release();
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(2));
    release();
    await first;
    expect(report.mock.calls.map(([outcome]) => outcome.message)).toEqual([
      "warranty.pdf added to the Inbox.",
      "receipt.pdf added to the Inbox.",
    ]);
    expect(waiting).toEqual({});
  });

  it("reports a file that couldn't be uploaded once, without trying again at once", async () => {
    const report = vi.fn();
    const offline = vi.fn(async () => {
      throw new Error("Failed to fetch");
    });
    const first = takeSharedFiles(offline, true, report);
    await takeSharedFiles(offline, true, report);
    await first;
    expect(offline).toHaveBeenCalledTimes(1);
    expect(kinds(report)).toEqual(["kept"]);
    // Not stuck: the next return to the app tries again.
    await takeSharedFiles(saved, true, report);
    expect(kinds(report)).toEqual(["kept", "added"]);
  });

  // An old WebView, or a page off the saved address: asked on every page
  // load, so a refusal must not look like a file that went wrong.
  it("stays quiet when the app refuses this page the plugin", async () => {
    const report = vi.fn();
    plugin.pending.mockRejectedValueOnce(new Error("Not available to a server's pages."));
    await takeSharedFiles(saved, true, report);
    expect(report).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
  });

  it("takes a newer file that replaced one whose upload failed meanwhile", async () => {
    const report = vi.fn();
    let fail = () => {};
    const upload = vi
      .fn<(form: FormData) => Promise<{ href?: string }>>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = () => reject(new Error("Failed to fetch")))))
      .mockResolvedValue({ href: "/documents/inbox" });
    const first = takeSharedFiles(upload, true, report);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    waiting = { ...pdf, id: "c3", name: "receipt.pdf" };
    await takeSharedFiles(upload, true, report);
    fail();
    await first;
    expect(report.mock.calls.map(([outcome]) => outcome.message)).toEqual([
      "warranty.pdf couldn't be uploaded. Hearth will try again when it next opens.",
      "receipt.pdf added to the Inbox.",
    ]);
    expect((upload.mock.calls[1][0].get("file") as File).name).toBe("receipt.pdf");
    expect(waiting).toEqual({});
  });

  it("says so when the phone can't hand the file over, and takes the next one", async () => {
    const report = vi.fn();
    plugin.pending.mockRejectedValueOnce(new Error("Hearth couldn't read the file that was sent to it. Nothing was added."));
    await takeSharedFiles(saved, true, report);
    expect(report).toHaveBeenCalledWith({ kind: "refused", message: "Hearth couldn't read the file that was sent to it. Nothing was added." });
    await takeSharedFiles(saved, true, report);
    expect(kinds(report)).toEqual(["refused", "added"]);
  });

});

describe("watching for a file", () => {
  it("asks at once, when the app says one arrived and when the app comes back into view, until stopped", async () => {
    const doc = new EventTarget() as EventTarget & { visibilityState: string };
    doc.visibilityState = "visible";
    vi.stubGlobal("document", doc);
    const take = vi.fn();
    const stop = watchSharedFiles(take);
    await Promise.resolve();
    expect(take).toHaveBeenCalledTimes(1);
    listeners[0]();
    expect(take).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(take).toHaveBeenCalledTimes(2);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(take).toHaveBeenCalledTimes(3);
    stop();
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(take).toHaveBeenCalledTimes(3);
    expect(removeListener).toHaveBeenCalled();
  });

  it("does nothing in a browser", () => {
    available = false;
    const take = vi.fn();
    watchSharedFiles(take)();
    expect(take).not.toHaveBeenCalled();
    expect(plugin.addListener).not.toHaveBeenCalled();
  });
});
