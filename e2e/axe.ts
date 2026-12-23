import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// #837: axe over the page as it stands, one line per element that fails.
// "Label in name" (WCAG 2.5.3) is off by default in axe, so it's switched on.
const AXE_SOURCE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

interface AxeResult {
  violations: { id: string; nodes: { target: unknown[]; html: string }[] }[];
}

export async function axeViolations(page: Page): Promise<string[]> {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (context: object, options: object) => Promise<AxeResult> } };
    const { violations } = await axe.run(
      // Next's own dev overlay isn't part of the app.
      { exclude: ["nextjs-portal"] },
      { resultTypes: ["violations"], rules: { "label-content-name-mismatch": { enabled: true } } },
    );
    return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0, 160)}`));
  });
}
