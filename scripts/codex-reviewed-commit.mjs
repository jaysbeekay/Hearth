// Prints the commit Codex has finished reviewing, for the `codex-review` check
// (.github/workflows/codex-review.yml). Reads Codex's own comments on the PR from
// stdin, one JSON object per line, and prints nothing when no review has finished.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Codex keeps one summary comment per PR and edits it. Only its first two lines are
// read: text further down can quote the PR.
const STATE = /^<!-- codex-pull-request-review-summary -->\s*<!-- codex-review-state:v1 (\{.*\}) -->/;

/** @param {{ body: string }[]} comments */
export function reviewedCommit(comments) {
  const states = comments.map(({ body }) => STATE.exec(body)?.[1]).filter(Boolean);
  if (states.length === 0) return null;
  const review = JSON.parse(states.at(-1)).code_review;
  if (review?.status !== "completed") return null;
  if (!/^[0-9a-f]{40}$/.test(review.commit_sha)) {
    throw new Error("Codex reported a finished review without a commit. Has its comment format changed?");
  }
  return review.commit_sha;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = readFileSync(0, "utf8").split("\n").filter(Boolean);
  const commit = reviewedCommit(lines.map((line) => JSON.parse(line)));
  if (commit) console.log(commit);
}
