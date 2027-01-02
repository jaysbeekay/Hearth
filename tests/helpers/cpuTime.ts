/**
 * Milliseconds of processor time `fn` takes. Unlike the clock, it doesn't
 * count waiting for a busy computer, so a limit on it means the work grew.
 */
export function cpuTime(fn: () => unknown): number {
  const before = process.cpuUsage();
  fn();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
