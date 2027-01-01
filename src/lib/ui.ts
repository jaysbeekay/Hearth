// #411 — the shared UI rules: the one place each card, pill, banner, button,
// input, overlay and page-width class string is decided. Components
// (Card, Pill, Banner, PageShell, SubmitButton) render these; anything
// that can't be one of those components (a <Link>, a <summary>, a <label>)
// takes the class string from here instead of re-declaring it.
//
// The rules, from the issue:
// - Type: five sizes (text-2xl/xl/base/sm/xs) and three weights: 400 for
//   body, 500 for UI text and titles, 600 only for section headings
//   (sectionHeadingClass) so they stand apart from 14px body copy (#558).
//   The app ships no font, so on a system stack without a semibold face
//   (Liberation Sans / DejaVu on Linux, some older Android Roboto) the
//   browser renders 600 as 700 and 500 as 400. Apple and Windows have both.
//   Sentence case, tabular-nums set once on body.
// - Shape: rounded-lg everywhere except rounded-full for the FAB, dots and
//   the account avatar;
//   1px borders; dashed only for the file drop zone; no card shadows, one
//   shadow-overlay for dialogs and menus.
// - Spacing: steps 1/2/3/4/6/8. Card padding p-4.
// - Buttons: primary / secondary / quiet / danger at one size, 36px visual
//   with a 44px hit area. At most one primary per page, row actions are
//   secondary, filled danger only inside confirm dialogs.
// - Icons: lucide at 16px in content, 20px in navigation.
// - Motion: transition-colors on hover, plus spinners.
//
// Pure and free of runtime imports beyond cn, so server and client
// components share it. Lookups go through Maps rather than indexing a plain
// object by a variable key, as lib/statusTone did before.

import { cn } from "@/lib/utils";

// Tailwind decides between two classes of one group by stylesheet order, not
// by their order in the class string, so a caller's extra class has to
// replace the base class of its group rather than sit beside it (a
// "max-sm:hidden" is fine, a bare "hidden" next to "inline-flex" is not).
// Ported from #504.
const CLASS_GROUPS: RegExp[] = [
  /^(inline-flex|flex|block|inline-block|hidden|grid)$/,
  /^(static|relative|absolute|fixed|sticky)$/,
  /^justify-/,
  /^items-/,
  /^gap-/,
  /^px-/,
  /^py-/,
  /^p-/,
  /^h-/,
  /^w-/,
  /^text-(xs|sm|base|xl|2xl)$/,
  /^leading-/,
  /^text-(foreground|muted|accent|accent-foreground|danger|danger-foreground|warning|success)$/,
  /^disabled:opacity-/,
  /^aria-disabled:opacity-/,
];

/** Base classes plus extras, where an extra replaces a base class of the same group. */
export function mergeClasses(base: string, extra?: string | false | null): string {
  if (!extra) return base;
  const extras = extra.split(/\s+/).filter(Boolean);
  const overridden = CLASS_GROUPS.filter((g) => extras.some((x) => g.test(x)));
  const kept = base.split(/\s+/).filter((b) => b && !overridden.some((g) => g.test(b)));
  return [...kept, ...extras].join(" ");
}

// ── Headings ────────────────────────────────────────────────────────────

/**
 * A section <h2>: 16px at weight 600. At 500 it sat only 100 weight units
 * and 1.14x in size above 14px body text; 600 gives the 200-unit step the
 * type hierarchy needs (#558). The page <h1> stays text-2xl at 500.
 */
export function sectionHeadingClass(className?: string) {
  return mergeClasses("text-base font-semibold", className);
}

/**
 * Running text that wraps over several lines (notes, Help answers): 14px on
 * a 24px line (1.71) and capped at 65ch, so lines stay readable (#558).
 * Single-line UI text keeps Tailwind's default leading.
 */
export function proseClass(className?: string) {
  return mergeClasses("max-w-prose text-sm leading-[1.5rem] text-foreground", className);
}

// ── Card ────────────────────────────────────────────────────────────────

const CARD_BASE = "rounded-lg border border-border bg-surface";

export interface CardOptions {
  /** `none` for a card whose rows carry their own padding (divide-y lists, tables). */
  padding?: "default" | "none";
  /** A card that is itself a link: the border takes the accent on hover. */
  interactive?: boolean;
}

/** The classes for a card: surface, 1px border, rounded-lg, p-4. No shadow. */
export function cardClass({ padding = "default", interactive = false }: CardOptions = {}, className?: string) {
  return mergeClasses(
    cn(
      CARD_BASE,
      padding === "default" && "p-4",
      interactive && "transition-colors hover:border-accent/50",
    ),
    className,
  );
}

/** A dialog panel or popover menu: the one place shadow-overlay is used. */
export function overlayClass(className?: string) {
  return mergeClasses(cn(CARD_BASE, "shadow-overlay"), className);
}

/** A bottom sheet on mobile: flush to the bottom edge, only the top corners rounded. */
export function sheetClass(className?: string) {
  return mergeClasses(cn("w-full rounded-t-lg border-t border-border bg-surface shadow-overlay"), className);
}

/** The centred dialog panel (Dialog's default). */
export function dialogPanelClass(className?: string) {
  return mergeClasses(overlayClass("w-full max-w-sm p-4"), className);
}

/** An empty state: a plain bordered box of muted, centred text. */
export function emptyStateClass(className?: string) {
  return mergeClasses(cn("rounded-lg border border-border p-6 text-center text-sm text-muted"), className);
}

// ── Pill ────────────────────────────────────────────────────────────────

export type PillTone = "danger" | "warning" | "success" | "accent" | "neutral" | "plain";

const PILL_BASE = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg py-0.5 text-xs font-medium";

const PILL_TONE = new Map<PillTone, string>([
  ["danger", "px-2 bg-danger/10 text-danger"],
  ["warning", "px-2 bg-warning/10 text-warning"],
  ["success", "px-2 bg-success/10 text-success"],
  ["accent", "px-2 bg-accent/10 text-accent"],
  ["neutral", "px-2 bg-muted/10 text-muted"],
  // No tint and no side padding: plain text that lines up with the pills.
  ["plain", "text-muted"],
]);

/**
 * A status pill. Pills are for states; filter chips are secondary buttons.
 * #953 — tinted pills are for states that need action or warn. Kinds, types,
 * places and informational states (ETF, Media, Latest, Snoozed, Current) are
 * "plain" secondary text.
 */
export function pillClass(tone: PillTone = "neutral", className?: string) {
  return mergeClasses(cn(PILL_BASE, PILL_TONE.get(tone)), className);
}

// ── Banner ──────────────────────────────────────────────────────────────

export type BannerTone = "danger" | "warning" | "success" | "neutral" | "plain";

const BANNER_TONE = new Map<BannerTone, string>([
  ["danger", "border-danger/30 bg-danger/10 text-danger"],
  ["warning", "border-warning/30 bg-warning/10 text-warning"],
  ["success", "border-success/30 bg-success/10 text-success"],
  ["neutral", "border-border bg-muted/10 text-foreground"],
  ["plain", "border-border bg-surface text-foreground"],
]);

/** Just the border, tint and text colour of a banner in a tone. */
export function bannerToneClass(tone: BannerTone) {
  return BANNER_TONE.get(tone) ?? "";
}

/**
 * A banner: a 1px tinted box of running text, rounded-lg, px-4 py-3, 24px
 * lines (#558). A 16px leading icon takes mt-1 to centre on the first line.
 */
export function bannerClass(tone: BannerTone = "neutral", className?: string) {
  return mergeClasses(cn("rounded-lg border px-4 py-3 text-sm leading-[1.5rem]", BANNER_TONE.get(tone)), className);
}

// ── Disabled ────────────────────────────────────────────────────────────

// #620 — one dimmed look for a control that can't be used right now: 50%.
// buttonClass and the input / select / textarea classes carry it already; a
// one-off control uses disabledClass, and something that isn't a control
// (a locked settings row) uses dimmedClass. An action that needs a
// connection is fainter while offline, at 40%: buttonClass's online option,
// or offlineClass on anything else.

/** For a plain <button> that doesn't use buttonClass. */
export const disabledClass = "disabled:opacity-50";

/** For an element shown as unavailable that has no disabled state of its own. */
export const dimmedClass = "opacity-50";

/** An action that needs a connection, while offline. */
export const offlineClass = "opacity-40";

// An offline link-as-button is usually aria-disabled too, and
// aria-disabled:opacity-50 ([aria-disabled="true"]) outranks a bare
// opacity-40, so offline replaces the base's disabled opacities as well.
const BUTTON_OFFLINE = `pointer-events-none ${offlineClass} disabled:opacity-40 aria-disabled:opacity-40`;

// ── Button ──────────────────────────────────────────────────────────────

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

// min-h-9 is the 36px visual (a label too long for its row wraps onto a
// second line rather than running off-screen); the ::before pseudo-element reaches 4px past every
// edge, so the hit area is at least 44px tall (and 44px wide for an icon
// button) without the button looking any bigger. ::before is placed from the
// padding box, so a bordered button reaches 5px past its 1px border.
const BUTTON_BASE =
  "relative inline-flex min-h-9 max-w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-3 py-1 text-center text-sm font-medium transition-colors before:absolute before:content-[''] disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50";

const HIT_AREA = "before:-inset-1";
const HIT_AREA_BORDERED = "before:-inset-[5px]";

const BUTTON_VARIANT = new Map<ButtonVariant, string>([
  ["primary", `${HIT_AREA} bg-accent text-accent-foreground hover:bg-accent/90`],
  ["secondary", `${HIT_AREA_BORDERED} border border-border-control bg-surface hover:bg-hover-surface`],
  ["quiet", `${HIT_AREA} hover:bg-hover`],
  ["danger", `${HIT_AREA} bg-danger text-danger-foreground hover:bg-danger/90`],
]);

export interface ButtonOptions {
  /** A square 36px button holding one icon (give it an aria-label). */
  icon?: boolean;
  /**
   * A destructive action that isn't the confirm button of a dialog (a row's
   * "Delete"): a secondary or quiet button with danger text. Filled danger
   * is only for the confirm button inside a confirm dialog.
   */
  destructive?: boolean;
  /** Greys a link-as-button out while offline. */
  online?: boolean;
}

export function buttonClass(
  variant: ButtonVariant = "secondary",
  { icon = false, destructive = false, online = true }: ButtonOptions = {},
  className?: string,
) {
  const styled = cn(BUTTON_BASE, BUTTON_VARIANT.get(variant), destructive && "text-danger");
  const base = online ? styled : mergeClasses(styled, BUTTON_OFFLINE);
  // Merged rather than appended: beside the base's px-3, a plain px-0 lost
  // on stylesheet order and squeezed a 20px icon to 12px.
  return mergeClasses(icon ? mergeClasses(base, "w-9 shrink-0 px-0") : base, className);
}

/**
 * A filter chip: a secondary button (not a pill) that stays pressed while
 * its filter is on. Pair it with aria-pressed.
 */
export function chipClass(active: boolean, className?: string) {
  return mergeClasses(
    cn(
      BUTTON_BASE,
      HIT_AREA_BORDERED,
      "border",
      active ? "border-accent bg-accent/10 text-accent" : "border-border-control bg-surface text-muted hover:bg-hover-surface",
    ),
    className,
  );
}

/**
 * A secondary-shaped button that carries a status tone (a summary count of
 * Overdue records that filters the list to them).
 */
export function toneButtonClass(tone: BannerTone, className?: string) {
  return mergeClasses(cn(BUTTON_BASE, HIT_AREA_BORDERED, "border", BANNER_TONE.get(tone)), className);
}

/** A row inside a popover menu (Export, the overflow menu). */
export function menuItemClass({ destructive = false }: { destructive?: boolean } = {}, className?: string) {
  return mergeClasses(
    cn(
      "flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm transition-colors hover:bg-hover",
      destructive && "text-danger",
    ),
    className,
  );
}

/**
 * The current entry in the sidebar's account footer: the avatar button while
 * on Settings, the Help icon on Help, the popover's Settings row. A bar down
 * its left edge marks it as well as the accent tint, since accent and muted
 * text differ in hue alone (WCAG 1.4.1, #558); pair it with
 * aria-current="page". The bar is ::after because buttons use ::before for
 * their hit area.
 */
export const accountCurrentClass =
  "relative bg-accent/10 text-accent after:pointer-events-none after:absolute after:inset-y-2 after:left-0 after:w-0.5 after:rounded-full after:bg-accent after:content-['']";

/** The round initials avatar on the account menu, at 32px (`md`) or 40px (`lg`). */
export function avatarClass(size: "md" | "lg" = "md", className?: string) {
  return mergeClasses(
    cn(
      "inline-flex shrink-0 items-center justify-center rounded-full bg-hover text-muted",
      size === "md" ? "h-8 w-8 text-xs" : "h-10 w-10 text-sm",
    ),
    className,
  );
}

// ── Form controls ───────────────────────────────────────────────────────

const INPUT_SHAPE =
  "h-9 pointer-coarse:h-11 text-scaled:h-auto text-scaled:min-h-11 w-full rounded-lg border px-3 text-sm outline-none transition-colors focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-50";

/**
 * The one input / select / textarea look: 36px tall (44px on a touch screen,
 * since a field can't carry a button's invisible hit area, #838), rounded-lg,
 * 1px border.
 * The border turns danger while FormMessage marks the field invalid (#406).
 */
export const inputClass = cn(INPUT_SHAPE, "border-border-control bg-background aria-invalid:border-danger");

/**
 * #406 — a field on an Import / Inbox review row: the input look, tinted
 * when extraction filled it in (accent for heuristics, foreground for AI) so
 * the user knows which values to check.
 */
export function reviewFieldClass(fill: "none" | "extracted" | "ai" = "none") {
  if (fill === "ai") return cn(INPUT_SHAPE, "border-foreground/60 bg-foreground/5 ring-2 ring-foreground/60");
  if (fill === "extracted") return cn(INPUT_SHAPE, "border-accent bg-accent/5 ring-1 ring-accent/40");
  return inputClass;
}

/** A native select: the input look, with room for SelectWrapper's chevron. */
export const selectClass = cn(inputClass, "appearance-none pr-8");

/** A textarea: the input look without the fixed height. */
export const textareaClass =
  "w-full rounded-lg border border-border-control bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-accent focus:ring-1 focus:ring-accent aria-invalid:border-danger disabled:opacity-50";

// ── Page widths ─────────────────────────────────────────────────────────

export type PageWidth = "list" | "detail" | "form" | "auth";

const PAGE_WIDTH = new Map<PageWidth, string>([
  ["list", "max-w-5xl"],
  ["detail", "max-w-3xl"],
  ["form", "max-w-2xl"],
  ["auth", "max-w-sm"],
]);

/** The page column: list/dashboard 5xl, detail 3xl, form and settings 2xl, auth sm. */
export function pageShellClass(width: PageWidth, className?: string) {
  return mergeClasses(cn("w-full space-y-6", PAGE_WIDTH.get(width)), className);
}

/** A page outside the app layout (sign-in, setup, errors): centred, clear of the status bar and home indicator (#783). */
export const centeredPageClass =
  "flex flex-1 items-center justify-center px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(2rem+env(safe-area-inset-top))]";

/**
 * The grid of record cards on a list page (#772). Columns follow the room the
 * grid actually has, not the window: with the Assistant panel open, a 1280px
 * window used to fit three cards into about 600px. Cards stay at least 18rem
 * wide (the whole row on a phone), so a 5xl page shows at most three.
 */
export const cardGridClass = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3";

// ── Navigation ──────────────────────────────────────────────────────────

// The current nav entry is marked by a bar as well as the accent colour:
// accent and muted text differ in hue alone (about 1.0:1), so colour can't
// be the only cue (WCAG 1.4.1, #558). Pair it with aria-current="page".
const NAV_BAR = "relative before:absolute before:rounded-full before:bg-accent before:content-['']";

/** The current entry in the sidebar: a tint and a bar down its left edge. */
export const sidebarActiveClass = `${NAV_BAR} bg-accent/10 text-accent before:inset-y-2 before:left-0 before:w-0.5`;

/** The current tab in the phone tab bar or its More sheet: a bar along its top edge. */
export const tabActiveClass = `${NAV_BAR} text-accent before:inset-x-3 before:top-0 before:h-0.5`;

// A settings form's Test button on the left and Save on the right, with the
// test's result on a full-width row beneath (TestConnectionButton inRow).
export const settingsActionRowClass = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2";

// ── Links ───────────────────────────────────────────────────────────────

/**
 * A link inside running text: underlined, since the accent alone is too
 * close in lightness to muted text to tell it apart (WCAG 1.4.1).
 */
export const inlineLinkClass = "text-accent underline underline-offset-2";

// ── Touch ───────────────────────────────────────────────────────────────

/**
 * For a text link or toggle that stands on its own, not inside a sentence: an
 * invisible hit area of at least 44x44px on a touch screen (#838), centred on
 * the text, so nothing moves. It needs 12px of free room above and below, and
 * an element that clips its overflow (`truncate`) cuts it off: use
 * `pointer-coarse:-my-3 pointer-coarse:py-3` there.
 */
export const tapAreaClass =
  "pointer-coarse:relative pointer-coarse:before:absolute pointer-coarse:before:inset-[min(0px,calc(50%-22px))] pointer-coarse:before:content-['']";

/** The label beside a checkbox, which is pressed as part of it. */
export const checkboxLabelClass = `text-sm ${tapAreaClass}`;
