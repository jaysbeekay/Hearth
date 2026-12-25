import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // #674 — Due records load through one module (src/lib/loadDueRecords.ts).
  // The Covers query fragments are how a hand-built Due query starts, so
  // only the files below may import them.
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/covers",
              importNames: ["COVERING_CONTRACTS"],
              message: "Load Due records with loadDueRecords/loadDueRecord (src/lib/loadDueRecords.ts) instead of building a Covers query (#674).",
            },
            {
              name: "@/lib/dueRecords",
              importNames: ["LIVE_TENANCY_AGREEMENTS"],
              message: "Load Due records with loadDueRecords/loadDueRecord (src/lib/loadDueRecords.ts) instead of building a Tenancy query (#674).",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      // The loader itself.
      "src/lib/loadDueRecords.ts",
      // Detail pages, which show a record's Covers and current Tenancy (#675).
      "src/app/\\(app\\)/contracts/\\[id\\]/page.tsx",
      "src/app/\\(app\\)/home/\\[id\\]/page.tsx",
      "src/app/\\(app\\)/vehicles/\\[id\\]/**",
      // Not Due queries: the lists' rough `?due=` filters (ADR 0002), the
      // Vehicles list and export showing Covered dates, and the notice shown
      // when saving a Contract changes what it Covers.
      "src/lib/listDue.ts",
      "src/app/\\(app\\)/vehicles/page.tsx",
      "src/app/api/export/vehicles/route.ts",
      "src/lib/coverNotice.ts",
      // Tests build fixture rows with them.
      "tests/**",
    ],
    rules: { "no-restricted-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "android/**/build/**",
    "next-env.d.ts",
    // Serwist writes the compiled service worker here during `next build`.
    // It's generated, bundled third-party code and gitignored, but eslint
    // still picked it up, so `npm run lint` failed with a `no-this-alias`
    // error on any machine that had run a build.
    "public/sw.js",
    "public/sw.js.map",
    "public/sw *.js",
    "public/sw *.js.map",
  ]),
]);

export default eslintConfig;
