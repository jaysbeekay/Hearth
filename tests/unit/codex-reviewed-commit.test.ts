import { describe, expect, it } from "vitest";
import { reviewedCommit } from "../../scripts/codex-reviewed-commit.mjs";

const SHA = "f5612329c36f3227a337e9ac28ceacd05648f84d";
const OTHER = "9b7e135c78478af723e8fe9caf56810b95aecde3";

function summary(codeReview: Record<string, unknown>, after = "") {
  const state = JSON.stringify({ code_review: codeReview, security_review: { status: null } });
  return { body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${state} -->\n\n${after}` };
}

describe("reviewedCommit", () => {
  it("returns the commit of a finished review, with or without findings", () => {
    expect(reviewedCommit([summary({ commit_sha: SHA, has_any_findings: false, status: "completed" })])).toBe(SHA);
    expect(reviewedCommit([summary({ commit_sha: SHA, has_any_findings: true, status: "completed" })])).toBe(SHA);
  });

  it("returns nothing while a review is running, failed or never started", () => {
    for (const status of ["in_progress", "failed", null]) {
      expect(reviewedCommit([summary({ commit_sha: SHA, status })])).toBeNull();
    }
    expect(reviewedCommit([])).toBeNull();
    expect(reviewedCommit([{ body: "You have reached your Codex usage limits for code reviews." }])).toBeNull();
  });

  it("ignores a state quoted further down a comment", () => {
    const quoted = summary({ commit_sha: OTHER, status: "completed" }).body;
    expect(reviewedCommit([{ body: `Suggestion:\n${quoted}` }])).toBeNull();
    expect(reviewedCommit([summary({ commit_sha: SHA, status: "completed" }, quoted)])).toBe(SHA);
  });

  it("uses the latest summary if there is more than one", () => {
    const first = summary({ commit_sha: SHA, status: "completed" });
    expect(reviewedCommit([first, summary({ commit_sha: OTHER, status: "completed" })])).toBe(OTHER);
    expect(reviewedCommit([first, summary({ commit_sha: OTHER, status: "in_progress" })])).toBeNull();
  });

  it("fails loudly when a finished review names no valid commit", () => {
    for (const commit_sha of [null, "f561232", "../../issues"]) {
      expect(() => reviewedCommit([summary({ commit_sha, status: "completed" })])).toThrow(/commit/);
    }
  });
});
