// #815 — how much bigger or smaller than usual Hearth's text is in the iPhone
// app, from the size iOS gives body text at the phone's text-size setting.
// 17px is that size at iOS's default, and the smallest setting gives 14px.
// Text stops at twice its usual size, as in the app's own screens (#621).

const DEFAULT_BODY_PX = 17;
const SMALLEST_BODY_PX = 14;
const LARGEST_SCALE = 2;

export function phoneTextScale(bodyPx: number): number {
  if (!Number.isFinite(bodyPx) || bodyPx <= 0) return 1;
  return Math.min(LARGEST_SCALE, Math.max(SMALLEST_BODY_PX / DEFAULT_BODY_PX, bodyPx / DEFAULT_BODY_PX));
}
