---
name: hearth
description: Working conventions for the Hearth repo. Use before writing, fixing, testing or reviewing code in Hearth.
---

# Hearth development

`CLAUDE.md` at the repo root is the source of truth. This skill only points into it,
so the two can't drift apart.

Before changing code, read these sections of `CLAUDE.md`:
- **Engineering rules and Definition of Done**: workflow, risk class, test-first bug
  fixes, sibling sweep, quality-gate rules, security negative-path tests, and the DoD
  checklist that goes in every PR body.
- **Read before changing** and **Conventions**: what to read in `docs/architecture.md` for
  each part of the app, and the rules the code follows.
- **Commands**: how to set up a worktree and run the checks.

Tests:
- Unit: Vitest, in `tests/unit/**/*.test.ts`. Run with `npm run test:unit` or
  `npm run test:coverage`. For real database writes, use `setupTestDb()` from
  `tests/helpers/testDb.ts`.
- E2E: Playwright, in `e2e/specs/*.spec.ts`. Run with `npm run test:e2e`, or one spec
  with `npx playwright test e2e/specs/<file>`.
- Logic in `src/lib` and `src/app/api` gets unit tests, including failure paths. UI
  behaviour gets Playwright coverage. Neither one replaces the other.
