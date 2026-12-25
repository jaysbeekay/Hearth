import type { Page } from "@playwright/test";

// What the web pages' check looks at.
const CONTROLS = "a[href], button, summary, select, textarea, input:not([type=hidden]), [role=button]";

/**
 * One line per visible control with a tap area under `minimum` px each way
 * (44, as #616 and #838 ask; the phone shell passes 48 on Android, #951). A
 * tap area is the control's box, widened by an absolutely placed ::before or
 * ::after (placed from the padding box, as the shared buttons do).
 *
 * On the web pages (the default), a checkbox, radio or file input also counts
 * its label, a link inside a sentence is exempt (WCAG 2.5.8), and a tap area
 * that reaches over another control is reported too. The phone shell passes
 * its own `controls`, and gets the size check alone with no exemptions.
 */
export async function tapAreaProblems(page: Page, controls?: string, minimum = 44): Promise<string[]> {
  return page.evaluate(({ selector, web, minimum }) => {
    interface Box { left: number; top: number; right: number; bottom: number }
    const union = (a: Box, b: Box): Box => ({
      left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
    });
    const boxOf = (el: Element): Box => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    // An element that hides its overflow, `truncate` included, cuts off what reaches past it.
    const clipped = (area: Box, el: Element | null): Box => {
      if (!el || el === document.body) return area;
      const edge = boxOf(el);
      const cut = ["hidden", "clip"].includes(getComputedStyle(el).overflowY);
      return clipped(!cut ? area : {
        left: Math.max(area.left, edge.left), top: Math.max(area.top, edge.top), right: Math.min(area.right, edge.right), bottom: Math.min(area.bottom, edge.bottom),
      }, el.parentElement);
    };
    const tapArea = (el: HTMLElement): Box => {
      let area = boxOf(el);
      const style = getComputedStyle(el);
      for (const pseudo of ["::before", "::after"]) {
        const p = getComputedStyle(el, pseudo);
        if (p.content === "none" || p.position !== "absolute") continue;
        const shift = p.transform === "none" ? new DOMMatrix() : new DOMMatrix(p.transform);
        const left = area.left + parseFloat(style.borderLeftWidth) + parseFloat(p.left) + shift.m41;
        const top = area.top + parseFloat(style.borderTopWidth) + parseFloat(p.top) + shift.m42;
        area = union(area, { left, top, right: left + parseFloat(p.width), bottom: top + parseFloat(p.height) });
      }
      // A checkbox or file input is pressed through its label; a text field's label just focuses it.
      if (web && el.matches("[type=checkbox], [type=radio], [type=file]")) {
        for (const label of (el as HTMLInputElement).labels ?? []) area = union(area, tapArea(label));
      }
      // A hidden file input or radio is only its label, which was measured above.
      return web && !el.matches(".sr-only") ? clipped(area, el) : area;
    };
    const inSentence = (el: HTMLElement) =>
      web && el.matches("a, button") && getComputedStyle(el).display === "inline" &&
      [...(el.parentElement?.childNodes ?? [])].some((n) => n.nodeType === Node.TEXT_NODE && /\p{L}/u.test(n.textContent ?? ""));
    // The nav, a sticky save bar: they float over whatever scrolls beneath.
    const within = (el: Element | null, positions: string[]): boolean =>
      el !== null && (positions.includes(getComputedStyle(el).position) || within(el.parentElement, positions));
    // A swipe row's Delete waits behind its card until the card is swiped away.
    const waitsBehind = (el: HTMLElement) => {
      if (!within(el.parentElement, ["absolute"])) return false;
      el.scrollIntoView({ block: "center" });
      const { left, top, right, bottom } = boxOf(el);
      const front = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return front !== null && !el.contains(front) && !front.contains(el);
    };
    const name = (el: HTMLElement) =>
      `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? (el.matches("input, select, textarea") ? el.id : el.innerText)).trim().replace(/\s+/g, " ").slice(0, 60)}"`;

    const areas = [...document.querySelectorAll<HTMLElement>(selector)]
      .filter((el) => el.checkVisibility({ visibilityProperty: true }))
      .filter((el) => !web || !el.closest("nextjs-portal, .leaflet-container, .sr-only-focusable, [inert]"))
      // A visually hidden input with no label is opened by a button of its own.
      .filter((el) => !web || !el.matches(".sr-only") || (el as HTMLInputElement).labels?.length)
      .map((el) => ({ el, floats: within(el, ["fixed", "sticky"]), behind: web && waitsBehind(el), exempt: inSentence(el) }))
      // Measured last, once nothing scrolls any more.
      .map((control) => ({ ...control, box: boxOf(control.el), area: tapArea(control.el) }));

    const problems: string[] = [];
    for (const { el, area, floats, behind, exempt } of areas) {
      const [width, height] = [area.right - area.left, area.bottom - area.top];
      if ((width < minimum - 0.5 || height < minimum - 0.5) && !exempt) problems.push(`${name(el)} is ${Math.round(width)}x${Math.round(height)}`);
      if (!web || behind) continue;
      for (const other of areas) {
        if (el.contains(other.el) || other.el.contains(el) || other.behind || other.exempt || other.floats !== floats) continue;
        const across = Math.min(area.right, other.box.right) - Math.max(area.left, other.box.left);
        const down = Math.min(area.bottom, other.box.bottom) - Math.max(area.top, other.box.top);
        if (across > 1 && down > 1) problems.push(`${name(el)} reaches over ${name(other.el)}`);
      }
    }
    return problems;
  }, { selector: controls ?? CONTROLS, web: controls === undefined, minimum });
}
