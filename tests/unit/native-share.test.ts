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
  clear: vi.fn<(options: { id?: string }) => Promise<void>>(async () => {
    waiting = {};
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

const { sharedFilesAvailable, takeSharedFile, watchSharedFiles } = await import("@/lib/nativeShare");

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
    expect(await takeSharedFile(offline, true)).toEqual({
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

  it("uploads once when asked twice at the same moment", async () => {
    const [first, second] = await Promise.all([takeSharedFile(saved, true), takeSharedFile(saved, true)]);
    expect([first.kind, second.kind].sort()).toEqual(["added", "none"]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("lets the next file through after a failed read", async () => {
    plugin.pending.mockRejectedValueOnce(new Error("Hearth couldn't read the file"));
    await expect(takeSharedFile(saved, true)).rejects.toThrow("couldn't read");
    expect((await takeSharedFile(saved, true)).kind).toBe("added");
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
