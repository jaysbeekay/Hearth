"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { phoneTextScale } from "@/lib/phoneTextSize";

/**
 * #815 — in the iPhone app, Hearth's text follows the phone's text-size
 * setting, which an iOS web view doesn't apply by itself. Text sizes are rem,
 * so the root's size carries it. Spacing is rem too (Tailwind's --spacing), so
 * it is pinned to its usual 4px: the text grows, and paddings, icons and tap
 * areas stay as they are. Rows that need to wrap with bigger text do so with
 * the text-scaled: variant, so nothing changes at the usual size. Android's web view enlarges text itself, and
 * browsers are left alone.
 */
export function PhoneTextSize() {
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios") return;
    const root = document.documentElement;
    const probe = document.createElement("div");
    probe.className = "text-size-probe";
    probe.setAttribute("aria-hidden", "true");
    probe.textContent = "M";
    document.body.append(probe);

    const clear = () => {
      root.style.removeProperty("font-size");
      root.style.removeProperty("--spacing");
      delete root.dataset.textScaled;
    };
    const apply = () => {
      const scale = phoneTextScale(parseFloat(getComputedStyle(probe).fontSize));
      if (scale === 1) {
        clear();
        return;
      }
      root.style.fontSize = `${16 * scale}px`;
      root.style.setProperty("--spacing", "4px");
      // For the text-scaled: styles in globals.css.
      root.dataset.textScaled = "";
    };
    apply();
    // The probe changes size when the setting changes, while the app is open or not.
    const observer = new ResizeObserver(apply);
    observer.observe(probe);
    return () => {
      observer.disconnect();
      probe.remove();
      clear();
    };
  }, []);
  return null;
}
