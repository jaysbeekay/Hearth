import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

// #1112 — a file sent to Hearth from another app, in the phone app connected
// to this server. The app keeps the file (HearthSharePlugin) until this page
// has uploaded it to the Inbox. Client-only. The standalone shell takes its
// own (takeSharedFile in ios-shell/www/app.js).

interface SharedFile {
  id?: string;
  name?: string;
  mimeType?: string;
  /** The file's bytes, base64. */
  data?: string;
  /** Why the app couldn't keep the file: "too-large" or "unreadable". */
  error?: string;
}

interface HearthSharePlugin {
  pending(): Promise<SharedFile>;
  clear(options: { id?: string }): Promise<void>;
  addListener(event: "sharedFile", listener: () => void): Promise<PluginListenerHandle>;
}

/** The last file this page uploaded, so one whose clear was lost isn't uploaded twice. */
const ADDED_KEY = "hearth.sharedFile.added";

const TOO_LARGE = "That file is too large (15MB max). Nothing was added.";
const UNREADABLE = "Hearth couldn't read the file that was sent to it. Nothing was added.";

let plugin: HearthSharePlugin | null = null;
function hearthShare(): HearthSharePlugin {
  plugin ??= registerPlugin<HearthSharePlugin>("HearthShare");
  return plugin;
}

/** Whether this page runs in a phone app that can hand it a file. */
export function sharedFilesAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("HearthShare");
}

function lastAdded(): string | null {
  try {
    return localStorage.getItem(ADDED_KEY);
  } catch {
    return null;
  }
}

function noteAdded(id: string) {
  try {
    localStorage.setItem(ADDED_KEY, id);
  } catch {
    // Without it, a lost clear means the file is uploaded again next time.
  }
}

function toFile(shared: SharedFile): File | null {
  try {
    const binary = atob(shared.data ?? "");
    if (binary.length === 0) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], shared.name || "Shared file", { type: shared.mimeType ?? "" });
  } catch {
    return null;
  }
}

export type SharedFileOutcome =
  | { kind: "none" }
  | { kind: "added"; message: string; href: string }
  /** Not added, and the app no longer has it. */
  | { kind: "refused"; message: string }
  /** Not added yet; the app still has it for the next try, or to discard. */
  | { kind: "kept"; id: string; message: string; discard: () => Promise<void> };

export type SharedFileUpload = (formData: FormData) => Promise<{ error?: string; href?: string }>;

/**
 * Uploads the file the app is holding, if any. The app's copy is the only
 * one once the sender's is gone, so it is cleared only when the server has
 * the file or has refused it; an upload that didn't get an answer keeps it.
 *
 * `skipId` is a file that was just kept: it is left alone, and only a newer
 * one that replaced it is taken.
 */
export async function takeSharedFile(
  upload: SharedFileUpload,
  canWrite: boolean,
  skipId?: string,
): Promise<SharedFileOutcome> {
  if (!sharedFilesAvailable()) return { kind: "none" };
  const shared = await hearthShare().pending();
  const id = shared.id;
  if (id && id === skipId) return { kind: "none" };
  // A failed clear leaves the file for the next time, which says the same again.
  const forget = () => (id ? hearthShare().clear({ id }).catch(() => undefined) : Promise.resolve());

  // The app has already dropped one it couldn't read, and that one has no id.
  if (shared.error) {
    await forget();
    return { kind: "refused", message: shared.error === "too-large" ? TOO_LARGE : UNREADABLE };
  }
  if (!id || shared.data === undefined) return { kind: "none" };
  if (lastAdded() === id) {
    await forget();
    return { kind: "none" };
  }
  const file = toFile(shared);
  if (!file) {
    await forget();
    return { kind: "refused", message: UNREADABLE };
  }
  if (!canWrite) {
    await forget();
    return { kind: "refused", message: `Your account has read-only access, so ${file.name} wasn't added.` };
  }

  const formData = new FormData();
  formData.set("file", file);
  let result: Awaited<ReturnType<SharedFileUpload>>;
  try {
    result = await upload(formData);
  } catch {
    // No answer, or one that isn't the server's: offline, signed out, a proxy
    // in between. It may never work, so the member can also discard the file.
    return {
      kind: "kept",
      id,
      message: `${file.name} couldn't be uploaded. Hearth will try again when it next opens.`,
      discard: forget,
    };
  }
  if (result.error) {
    await forget();
    return { kind: "refused", message: `${file.name} wasn't added. ${result.error}` };
  }
  noteAdded(id);
  await forget();
  return { kind: "added", message: `${file.name} added to the Inbox.`, href: result.href ?? "/documents/inbox" };
}

let taking = false;
let askedSince = false;

/**
 * Takes what is waiting, one at a time, and reports each outcome that has
 * something to say. Asked again while it is busy, it looks once more when it
 * is done: a newer file may have arrived meanwhile.
 */
export async function takeSharedFiles(
  upload: SharedFileUpload,
  canWrite: boolean,
  report: (outcome: SharedFileOutcome) => void,
): Promise<void> {
  if (taking) {
    askedSince = true;
    return;
  }
  taking = true;
  try {
    let kept: string | undefined;
    do {
      askedSince = false;
      // The app rejects with its own message when it couldn't read the file.
      // Any other rejection is the app refusing this page the plugin (an old
      // WebView, a page off the saved address), with or without a file.
      const outcome = await takeSharedFile(upload, canWrite, kept).catch(
        (error: unknown): SharedFileOutcome =>
          error instanceof Error && error.message.includes("couldn't read the file")
            ? { kind: "refused", message: UNREADABLE }
            : { kind: "none" },
      );
      if (outcome.kind !== "none") report(outcome);
      // A file that was kept is still there, and trying it again now would
      // only fail again. A newer one may have replaced it meanwhile, though.
      if (outcome.kind === "kept") kept = outcome.id;
    } while (askedSince);
  } finally {
    taking = false;
  }
}

/**
 * Calls `take` now, when the app says a file arrived, and each time the app
 * comes back into view (the retry for an upload that failed). Returns the
 * function that stops it.
 */
export function watchSharedFiles(take: () => void): () => void {
  if (!sharedFilesAvailable()) return () => {};
  let stopped = false;
  let handle: PluginListenerHandle | null = null;
  hearthShare()
    .addListener("sharedFile", take)
    .then((h) => {
      if (stopped) h.remove().catch(() => undefined);
      else handle = h;
    })
    .catch(() => undefined);
  const onVisible = () => {
    if (document.visibilityState === "visible") take();
  };
  document.addEventListener("visibilitychange", onVisible);
  take();
  return () => {
    stopped = true;
    handle?.remove().catch(() => undefined);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
