import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// #704 — docker-compose.https.yml lists the app's environment by hand
// and had drifted from docker-compose.yml. It dropped SETUP_TOKEN, so the
// first-run setup gate was silently off on HTTPS deployments. Both files must
// pass the app the same variables.

const root = path.resolve(__dirname, "../..");

const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/**
 * The variable names under the `app` service's `environment:` block. Stops
 * where the indentation drops back out of the block, and throws on any line
 * inside it that isn't a plain `KEY: value` or a comment, so a layout change
 * can't silently hide keys from the comparison.
 */
function appEnvironmentKeys(file: string): string[] {
  const lines = read(file).split(/\r?\n/);
  const app = lines.indexOf("  app:");
  const env = lines.indexOf("    environment:", app);
  if (app === -1 || env === -1) throw new Error(`${file}: no app environment block`);

  const keys: string[] = [];
  for (const line of lines.slice(env + 1)) {
    if (line.trim() === "" || /^\s*#/.test(line)) continue;
    if (/^ {0,4}\S/.test(line)) break;
    const match = /^ {6}([A-Z0-9_]+): /.exec(line);
    if (!match) throw new Error(`${file}: unexpected line in app environment: ${line}`);
    keys.push(match[1]);
  }
  return keys;
}

/** README's inline copy of docker-compose.yml. */
function readmeComposeBlock(): string {
  const readme = read("README.md");
  const marker = "[`docker-compose.yml`](docker-compose.yml):\n\n```yaml\n";
  const start = readme.indexOf(marker);
  if (start === -1) throw new Error("README.md: docker-compose.yml block not found");
  const body = start + marker.length;
  return readme.slice(body, readme.indexOf("\n```", body));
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

  it("trusts X-Forwarded-For only in the HTTPS deployment, whose nginx overwrites it (#708)", () => {
    expect(read("docker-compose.https.yml")).toContain("TRUST_PROXY: ${TRUST_PROXY:-true}");
    expect(read("docker-compose.yml")).toContain("TRUST_PROXY: ${TRUST_PROXY:-}");
  });

  it("has the same variables in both files", () => {
    expect([...https].sort()).toEqual([...plain].sort());
  });

  // A guessable default topic on the public ntfy.sh is world-readable.
  it("has no default ntfy topic in either file", () => {
    for (const file of ["docker-compose.yml", "docker-compose.https.yml"]) {
      expect(read(file)).toMatch(/^ {6}NTFY_TOPIC: \$\{NTFY_TOPIC:-\}$/m);
    }
  });

  // #773 — a localhost default made isAppUrlConfigured() true on a stock
  // install, so reminder emails, pushes and password resets carried
  // http://localhost links that open nothing on the recipient's device.
  it("has no default APP_URL in either file or in .env.example (#773)", () => {
    for (const file of ["docker-compose.yml", "docker-compose.https.yml"]) {
      expect(read(file)).toMatch(/^ {6}APP_URL: \$\{APP_URL:-\}$/m);
    }
    expect(read(".env.example")).toMatch(/^APP_URL=""$/m);
  });

  // README carried an older copy that had drifted the same way (no
  // SETUP_TOKEN, a guessable NTFY_TOPIC default).
  it("matches README's copy of docker-compose.yml", () => {
    expect(readmeComposeBlock()).toBe(read("docker-compose.yml").trimEnd());
  });
});
