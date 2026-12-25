import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const DUE_LOADER_MESSAGE =
  "Load Due records with loadDueRecords/loadDueRecord (src/lib/loadDueRecords.ts) instead of building a Covers or Tenancy query (#674).";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // #674 — Due records load through one module (src/lib/loadDueRecords.ts).
  // The Covers and Tenancy query fragments are how a hand-built Due query
  // starts, so only the files below may import them. (The pure Covers
  // helpers, like isCovering and withVehicleCovers, stay open: list cards use
  // them to show Covered dates.) This checks import names only: the record
  // adapters (#675), require() and import() aren't covered, so a clean lint
  // doesn't prove there is no hand-built Due query.
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "@/lib/covers", importNames: ["COVERING_CONTRACTS"], message: DUE_LOADER_MESSAGE },
            {
              name: "@/lib/dueRecords",
              importNames: ["LIVE_TENANCY_AGREEMENTS", "TENANCY_AGREEMENT_SELECT"],
              message: DUE_LOADER_MESSAGE,
            },
            { name: "@/lib/listDue", importNames: ["VEHICLE_DUE_SELECT"], message: DUE_LOADER_MESSAGE },
          ],
          patterns: [
            { group: ["**/covers"], importNames: ["COVERING_CONTRACTS"], message: DUE_LOADER_MESSAGE },
            {
              group: ["**/dueRecords"],
              importNames: ["LIVE_TENANCY_AGREEMENTS", "TENANCY_AGREEMENT_SELECT"],
              message: DUE_LOADER_MESSAGE,
            },
            { group: ["**/listDue"], importNames: ["VEHICLE_DUE_SELECT"], message: DUE_LOADER_MESSAGE },
          ],
        },
      ],
    },
  },
  {
    // This turns the whole rule off here, so a later restriction added above
    // won't apply to these files either.
    files: [
      // The loader itself.
      "src/lib/loadDueRecords.ts",
      // Detail and edit pages, which show a record's Covers and current Tenancy (#675).
      "src/app/\\(app\\)/contracts/\\[id\\]/page.tsx",
      "src/app/\\(app\\)/home/\\[id\\]/page.tsx",
      "src/app/\\(app\\)/vehicles/\\[id\\]/edit/page.tsx",
      // The lists' and Search's rough `?due=` filters (ADR 0002), which ask
      // the Due policy in memory; tests/unit/list-due.test.ts checks them
      // against the loader.
      "src/lib/listDue.ts",
      "src/app/api/search/route.ts",
      // Not Due queries: the Vehicles list and export showing Covered dates,
      // and the notice shown when saving a Contract changes what it Covers.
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
