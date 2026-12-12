import { describe, expect, it } from "vitest";
import { mapPopupContent } from "@/lib/mapPopup";

// #711 — Leaflet's bindPopup renders a string as HTML, so a property label
// with markup in it was injected into the page. The popup now gets an
// element whose text is the label.

type FakeElement = { tag: string; textContent: string | null };

describe("mapPopupContent", () => {
  it("puts the label in as text, never as markup", () => {
    const label = '<img src=x onerror="alert(1)">Beach house';
    const created: FakeElement[] = [];
    const doc = {
      createElement(tag: "span"): FakeElement {
        const el: FakeElement = { tag, textContent: null };
        Object.defineProperty(el, "innerHTML", {
          set() {
            throw new Error("innerHTML must not be set");
          },
        });
        created.push(el);
        return el;
      },
    };

    const content = mapPopupContent(doc, label);

    expect(created).toEqual([content]);
    expect(content).toEqual({ tag: "span", textContent: label });
  });
});
