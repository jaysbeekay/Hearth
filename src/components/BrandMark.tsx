import { cn } from "@/lib/utils";

// #953 — Hearth's own mark: the app icon (public/icon.svg), a flame on a
// rounded tile, drawn in the accent colours so it follows light and dark
// mode. Decorative: the "Hearth" name beside it carries the meaning.
export function BrandMark({ large = false, className }: { large?: boolean; className?: string }) {
  // 24px beside the sidebar name; 40px above the sign-in and setup forms.
  const side = large ? 40 : 24;
  return (
    <svg viewBox="0 0 512 512" width={side} height={side} aria-hidden="true" focusable="false" className={cn("shrink-0", className)}>
      <rect width="512" height="512" rx="96" className="fill-accent" />
      <path
        className="fill-accent-foreground"
        fillRule="evenodd"
        d="M256,84 C220,132 168,196 168,270 C168,333 205,382 256,382 C307,382 344,333 344,270 C344,196 292,132 256,84 Z M256,150 C276,186 296,220 296,258 C296,290 278,312 256,312 C242,312 232,300 232,286 C232,270 244,262 250,248 C254,238 250,226 242,220 C252,222 260,214 256,150 Z"
      />
    </svg>
  );
}

/** The mark and name together, for the sign-in and setup pages. */
export function BrandLockup() {
  return (
    <div className="flex items-center gap-3">
      <BrandMark large />
      <span className="font-display text-xl font-medium text-foreground">Hearth</span>
    </div>
  );
}
