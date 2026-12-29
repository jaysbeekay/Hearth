export function parseThresholds(value: string | null | undefined, defaultDays = "30,14,7,1"): number[] {
  const source = value && value.trim() ? value : defaultDays;
  const days = source
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);

  return Array.from(new Set(days)).sort((a, b) => a - b);
}

/** "30, 14, 7 and 1 days" / "1 day" — the thresholds a value resolves to, in words. */
export function describeThresholds(days: number[]): string {
  if (days.length === 0) return "no days";
  const sorted = [...days].sort((a, b) => b - a);
  const list =
    sorted.length === 1 ? `${sorted[0]}` : `${sorted.slice(0, -1).join(", ")} and ${sorted[sorted.length - 1]}`;
  return `${list} ${sorted.length === 1 && sorted[0] === 1 ? "day" : "days"}`;
}
