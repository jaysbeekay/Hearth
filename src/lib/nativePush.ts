import { Capacitor, registerPlugin } from "@capacitor/core";
import type { DroppableSubscription } from "@/lib/pushClient";
import { safeReminderPath } from "@/lib/nativeReminders";

// #1082 — true push in the phone app. Its WebView has no Web Push, so the
// app's own HearthPush plugin gets the phone's push token and makes the keys,
// and the phone is saved as an ordinary push device of its member: the
// endpoint is the app's relay, which passes the server's encrypted Reminders
// to Apple or Google, and the app decrypts them. Client-only.
//
// A build without the plugin (or without its push configuration) keeps the
// Reminders scheduled on the phone (nativeReminders.ts).

export interface NativePushRegistration {
  /** `https://<relay>/push/<ios|android>/<token>`, as the app builds it. */
  endpoint: string;
  /** The phone's P-256 public key and auth secret, base64url. The private key stays in the app. */
  keys: { p256dh: string; auth: string };
}

export interface NativePushState extends Partial<NativePushRegistration> {
  /** The member it was turned on for. The app shows a Reminder's text only to them. */
  userId?: string | null;
  /** The endpoint before the phone's push token last changed, until register() is called again. */
  previousEndpoint?: string | null;
}

export interface HearthPushPlugin {
  /** Asks to show notifications if it must, then registers with Apple or Google. Rejects when not allowed. */
  register(options: { userId: string }): Promise<NativePushRegistration>;
  /** What is registered now, without asking for anything. No endpoint when push is off. */
  current(): Promise<NativePushState>;
  /** Forgets the token, the keys and the member. */
  unregister(): Promise<void>;
  addListener(event: "reminderTapped", listener: (tap: { url?: unknown }) => void): Promise<{ remove: () => Promise<void> }>;
}

let plugin: HearthPushPlugin | null = null;
function hearthPush(): HearthPushPlugin {
  plugin ??= registerPlugin<HearthPushPlugin>("HearthPush");
  return plugin;
}

/** Whether this page runs in a phone app that can take true push. */
export function nativePushAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("HearthPush");
}

/** How the phone is named in the member's device list. */
export function nativePushLabel(platform: string = Capacitor.getPlatform()): string {
  return platform === "ios" ? "Hearth app on iPhone or iPad" : platform === "android" ? "Hearth app on Android" : "Hearth app";
}

/** How long the app has to answer a call that shows nothing to the person (#787: a dropped call never settles). */
export const NATIVE_PUSH_ANSWER_MS = 5000;

function answered<T>(call: Promise<T>, ms = NATIVE_PUSH_ANSWER_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The Hearth app on this phone didn't respond. Update the app or restart it, then try again.")), ms);
  });
  return Promise.race([call, tooLong]).finally(() => clearTimeout(timer));
}

function registration(value: NativePushState | NativePushRegistration): NativePushRegistration | null {
  const { endpoint, keys } = value;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) return null;
  if (typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

type Result = { error?: string; success?: string } | null;

export interface NativePushDeps {
  plugin?: HearthPushPlugin;
  save: (input: unknown) => Promise<Result>;
  refresh: (input: unknown) => Promise<{ registered: boolean }>;
  remove: (input: unknown) => Promise<Result>;
  /** Cancels the Reminders scheduled on the phone, so none shows twice. */
  turnOffLocal: () => Promise<void>;
}

/**
 * "Notify this phone": registers the phone and saves it as `userId`'s push
 * device. If the server won't have it, the phone is unregistered again, so
 * it isn't left with a token nothing sends to.
 */
export async function turnOnNativePush(userId: string, deps: NativePushDeps): Promise<Result> {
  const app = deps.plugin ?? hearthPush();
  // An app that doesn't answer this won't answer register() either, which has no limit.
  const before = await answered(app.current());
  // No time limit: the person may take a while over the permission prompt.
  const made = registration(await app.register({ userId }));
  if (!made) {
    await app.unregister().catch(() => {});
    return { error: "This phone gave an invalid push registration. Update the Hearth app, then try again." };
  }
  const previous = before.userId === userId ? (before.previousEndpoint ?? before.endpoint) : null;
  const result = await deps.save({
    ...made,
    deviceLabel: nativePushLabel(),
    ...(previous && previous !== made.endpoint ? { previousEndpoint: previous } : {}),
  });
  if (result?.error) {
    await app.unregister().catch(() => {});
    return result;
  }
  // Push is on. If the phone's own Reminders can't be cancelled just now,
  // one may show twice; that's better than reporting push as failed.
  await deps.turnOffLocal().catch(() => {});
  return { success: "Reminders will arrive on this phone, even when Hearth is closed." };
}

/**
 * Whether true push is on here for `userId`, keeping the server's row
 * current. A phone registered for another member, or one the server has no
 * row for (removed from another device), is unregistered. A phone whose push
 * token changed is saved again under its new address.
 */
export async function checkNativePush(userId: string, deps: NativePushDeps): Promise<"on" | "off"> {
  const app = deps.plugin ?? hearthPush();
  const state = await answered(app.current());
  const made = registration(state);
  if (!made) return "off";
  if (state.userId !== userId) {
    await app.unregister().catch(() => {});
    return "off";
  }
  const moved = state.previousEndpoint && state.previousEndpoint !== made.endpoint;
  // A changed token: the same keys are saved under the new address. The app
  // keeps reporting the old one, so a save that fails is made again on the
  // next check instead of the phone being taken for one the server dropped.
  const registered = moved
    ? !(await deps.save({ ...made, deviceLabel: nativePushLabel(), previousEndpoint: state.previousEndpoint }))?.error
    : (await deps.refresh({ ...made, deviceLabel: nativePushLabel() })).registered;
  if (!registered) {
    await app.unregister().catch(() => {});
    return "off";
  }
  // Again on each check: a cancel that failed when push was turned on would
  // otherwise leave every Reminder showing twice for good.
  await deps.turnOffLocal().catch(() => {});
  return "on";
}

/** "Turn off": the server's row goes first, so nothing is sent to a phone that has stopped listening. */
export async function turnOffNativePush(deps: NativePushDeps): Promise<Result> {
  const app = deps.plugin ?? hearthPush();
  const { endpoint } = await answered(app.current());
  const result = endpoint ? await deps.remove({ endpoint }) : null;
  if (result?.error) return result;
  await answered(app.unregister());
  return { success: "Reminders are off for this phone." };
}

/**
 * For the sign-in page's cleanup: the phone's registration as something that
 * can be dropped, or null in a browser or when push is off. Throws when the
 * app couldn't be asked, so the caller tries again.
 */
export async function nativePushSubscription(app: HearthPushPlugin = hearthPush()): Promise<DroppableSubscription | null> {
  if (!nativePushAvailable()) return null;
  const { endpoint } = await answered(app.current());
  if (!endpoint) return null;
  return { endpoint, unsubscribe: () => answered(app.unregister()).then(() => true) };
}

/**
 * The phone's registration, for signing out: the server's row goes with the
 * session (the next member here would otherwise be refused the address, as
 * another account's), and is put back if the sign-out fails. Undefined in a
 * browser, when push is off, or when the app couldn't be asked.
 */
export async function nativePushRegistration(app?: HearthPushPlugin): Promise<NativePushRegistration | undefined> {
  if (!app && !nativePushAvailable()) return undefined;
  try {
    return registration(await answered((app ?? hearthPush()).current())) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Opens a tapped push Reminder's record. Returns a remover. */
export function openTappedPushes(open: (path: string) => void, app?: HearthPushPlugin): () => void {
  if (!app && !nativePushAvailable()) return () => {};
  const handle = (app ?? hearthPush()).addListener("reminderTapped", ({ url }) => {
    const path = safeReminderPath(url);
    if (path) open(path);
  });
  return () => {
    void handle.then((h) => h.remove()).catch(() => {});
  };
}
