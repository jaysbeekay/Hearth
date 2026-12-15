/**
 * The marker popup's content as text (#711). Leaflet's bindPopup treats a
 * string as HTML, so a property label with markup in it was rendered as
 * markup.
 */
export function mapPopupContent<T extends { textContent: string | null }>(
  doc: { createElement(tag: "span"): T },
  label: string,
): T {
  const span = doc.createElement("span");
  span.textContent = label;
  return span;
}
