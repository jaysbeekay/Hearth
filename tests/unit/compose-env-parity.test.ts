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

/** The lines of the `app` service, up to the next service or top-level key. */
function appServiceLines(file: string): string[] {
  const lines = read(file).split(/\r?\n/);
  const app = lines.indexOf("  app:");
  if (app === -1) throw new Error(`${file}: no app service`);
  const rest = lines.slice(app + 1);
  const end = rest.findIndex((line) => /^ {0,2}[^\s#]/.test(line));
  return end === -1 ? rest : rest.slice(0, end);
}

/** The self-hosting guide's inline copy of docker-compose.yml. */
function guideComposeBlock(): string {
  const guide = read("docs/self-hosting.md");
  const marker = "[`docker-compose.yml`](../docker-compose.yml):\n\n```yaml\n";
  const start = guide.indexOf(marker);
  if (start === -1) throw new Error("docs/self-hosting.md: docker-compose.yml block not found");
  const body = start + marker.length;
  return guide.slice(body, guide.indexOf("\n```", body));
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

  // What makes trusting the header safe (#744): nginx replaces whatever the
  // client sent, and clients can't reach the app without going through nginx.
  it("has nginx overwrite X-Forwarded-For with the client's address", () => {
    const values = [...read("nginx/nginx.conf").matchAll(/^\s*proxy_set_header\s+X-Forwarded-For\s+(.+);/gim)].map((m) => m[1]);
    expect(values).toEqual(["$remote_addr"]);
  });

  it("doesn't publish the app's port in the HTTPS deployment", () => {
    const publishes = (file: string) => appServiceLines(file).some((line) => /^ {4}(ports|network_mode):/.test(line));
    expect(publishes("docker-compose.https.yml")).toBe(false);
    // The plain file does publish it, so this shows the check can see a mapping.
    expect(publishes("docker-compose.yml")).toBe(true);
  });

  it("has the same variables in both files", () => {
    expect([...https].sort()).toEqual([...plain].sort());
  });

  // #1139: a setting documented in .env.example but not listed in the compose
  // file is ignored without a word when it's set in .env.
  it("passes the app every variable in .env.example", () => {
    const documented = [...read(".env.example").matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
    expect(documented.length).toBeGreaterThan(50);
    // Fixed on purpose: both must stay inside the mounted ./data folder.
    const fixed = ["DATABASE_URL", "UPLOADS_DIR"];
    for (const file of ["docker-compose.yml", "docker-compose.https.yml"]) {
      const compose = read(file);
      const ignored = documented.filter((name) => !compose.includes(`\n      ${name}: \${${name}:-`));
      expect(ignored, file).toEqual(fixed);
    }
  });

  // #1139: blank means "make one on first start" (docker-entrypoint.sh). A
  // default here would be public, so anyone could forge a session with it.
  it("has no default AUTH_SECRET in either file or in .env.example", () => {
    for (const file of ["docker-compose.yml", "docker-compose.https.yml"]) {
      expect(read(file)).toMatch(/^ {6}AUTH_SECRET: \$\{AUTH_SECRET:-\}$/m);
    }
    expect(read(".env.example")).toMatch(/^AUTH_SECRET=""$/m);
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

  // The guide (then part of README) carried an older copy that had drifted the same way (no
  // SETUP_TOKEN, a guessable NTFY_TOPIC default).
  it("matches the self-hosting guide's copy of docker-compose.yml", () => {
    expect(guideComposeBlock()).toBe(read("docker-compose.yml").trimEnd());
  });
});
