import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// #704 — docker-compose.https.yml lists the app's environment by hand
// and had drifted from docker-compose.yml. It dropped SETUP_TOKEN, so the
// first-run setup gate was silently off on HTTPS deployments. Both files must
// pass the app the same variables.

const root = path.resolve(__dirname, "../..");

/** The variable names under the `app` service's `environment:` block. */
function appEnvironmentKeys(file: string): string[] {
  const lines = readFileSync(path.join(root, file), "utf8").split("\n");
  const app = lines.indexOf("  app:");
  const env = lines.indexOf("    environment:", app);
  if (app === -1 || env === -1) throw new Error(`${file}: no app environment block`);

  const keys: string[] = [];
  for (const line of lines.slice(env + 1)) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const match = /^ {6}([A-Z0-9_]+):/.exec(line);
    if (!match) break;
    keys.push(match[1]);
  }
  return keys;
}

describe("compose files pass the app the same environment", () => {
  const plain = appEnvironmentKeys("docker-compose.yml");
  const https = appEnvironmentKeys("docker-compose.https.yml");

  it("reads a non-trivial environment from both files", () => {
    expect(plain.length).toBeGreaterThan(20);
    expect(https.length).toBeGreaterThan(20);
  });

  it("passes SETUP_TOKEN in the HTTPS deployment", () => {
    expect(https).toContain("SETUP_TOKEN");
  });

  it("has the same variables in both files", () => {
    expect([...https].sort()).toEqual([...plain].sort());
  });
});
