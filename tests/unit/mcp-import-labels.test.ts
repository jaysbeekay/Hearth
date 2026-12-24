import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/mcpImports", () => ({ approveMcpImports: vi.fn(), rejectMcpImports: vi.fn() }));

import { McpImportReviewClient } from "@/components/McpImportReviewClient";

describe("a proposed import's labels", () => {
  it.each([
    ["HOME_INSURANCE", "Policy number"],
    ["TELECOM", "Contract number"],
  ])("a %s contract's number is its %s (#820)", (category, label) => {
    const html = renderToStaticMarkup(
      createElement(McpImportReviewClient, {
        canWrite: true,
        proposals: [
          {
            id: "p1",
            kind: "CONTRACT",
            summary: "Cover",
            tokenLabel: "agent",
            createdAt: "2026-12-24T00:00:00.000Z",
            data: { category, contractNumber: "HC-1" },
            duplicates: [],
          },
        ],
      }),
    );
    expect(html).toContain(`>${label}</dt>`);
  });
});
