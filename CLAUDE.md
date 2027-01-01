# Repo instructions for Claude Code

## What this is

Hearth is a self-hostable household management app (contracts/warranties, and opt-in
Travel/Home/Vehicles/Inventory/Wealth modules) built with Next.js App Router + TypeScript,
Prisma 7 (SQLite via `@prisma/adapter-libsql`), NextAuth v5 (credentials + JWT), Tailwind
CSS v4, Zod, node-cron. It's designed to be run by one household, storing sensitive
personal/financial data — auth-gating and input validation matter everywhere.

## Commands

`package.json` has the scripts. What it doesn't say:

- `scripts/new-worktree.sh <branch>` makes a worktree ready to run every check.
- Type-check with `npx tsc --noEmit`.
- Run `npx prisma generate` after an install or a schema change; the client goes to
  `src/generated/prisma`. Edit `prisma/schema.prisma`, then `npx prisma migrate dev`.
- One browser spec: `npx playwright test e2e/specs/<file>`. The suite uses port 3000, so only
  one checkout can run it at a time.
- `npm run test:mobile-packages` needs both phone apps built, or `-- android` / `-- ios` for one.
- Unit tests that write to a database use `setupTestDb()` (`tests/helpers/testDb.ts`) and stub
  `next/cache` with `vi.mock`.

## Read before changing

[`docs/architecture.md`](docs/architecture.md) explains each part. Read its section first when
you touch:

- **Offline or `/api/sync`**: a step added to a server action is also needed in its sync
  handler. `tests/unit/sync-online-parity.test.ts` compares the two.
- **Phone app** (`ios-shell/www/app.js`, `ios/`, `android/`): it repeats `src` by hand, so a
  new field, module or rule is needed in both. Shared rules have case files in `tests/fixtures/`.
- **Document scanning**, **notifications**, **backups**, **MCP**, **wealth**, **document storage**,
  **auth** or **opt-in modules**.

Also:

- **A page's appearance changed**: regenerate its screenshot, see `docs/agents/screenshots.md`.
- **Next.js**: this version differs from the one you know. Read the guide for the feature in
  `node_modules/next/dist/docs/` before writing code, and heed deprecation notices.
- **Domain words and decisions**: `GLOSSARY.md` and `docs/adr/`, see `docs/agents/domain.md`.
- **Issues**: `docs/agents/issue-tracker.md`; triage labels: `docs/agents/triage-labels.md`.

## Conventions

- Route groups: `src/app/(app)/*` are authenticated pages sharing the sidebar/bottom-nav
  layout (`layout.tsx`); `src/app/login`, `src/app/setup`, `src/app/forgot-password`,
  `src/app/reset-password` are outside it.
- Zod schemas in `src/lib/validation/` are the single source of truth for validation,
  which runs only on the server (server actions, and the sync, MCP, chat and import
  handlers); forms submit `FormData` and show the action's error. Client forms import only option lists and labels from these files (e.g.
  `TRADE_TYPES`), so check those call sites too when renaming or removing a value.
  `firstIssueMessage`-style helpers convert Zod errors to the `ActionState` shape
  (`{ error, success, values }`) returned by every action for `useActionState`/form
  display.
- Prisma client is generated to `src/generated/prisma` (not the default `node_modules`
  location) — import types from `@/generated/prisma/enums` etc., and re-run
  `npx prisma generate` after pulling schema changes.
- Multi-user is household-wide, not per-user-siloed: everyone in the household sees and
  can edit the same contracts/trips/properties/etc. `createdById` on those rows is audit
  metadata only — never use it as an authorization check, or you reintroduce #151, where
  a record was visible in the UI but the server refused to update, sync or calendar it.
  Chat threads are the one deliberate exception and stay private to their creator.
  Role (`ADMIN`/`MEMBER`/`READONLY`) gates *actions*, not visibility: `READONLY` blocks
  all writes (enforced in each domain's `requireUser()`), and `ADMIN` gates
  household-administration actions (user management, webhooks, backups, module toggles).
  Creating, editing and deleting the household's own records is open to every
  non-`READONLY` member — deletion is deliberately *not* admin-only.
- CHANGELOG.md follows Keep a Changelog; see "Releasing" in `docs/development.md` for the
  full release process (bump `[Unreleased]` → version section, bump `package.json`, tag).

## Issue logging

When I give you raw feedback, classify it as `type:bug` or `type:enhancement`,
then create it:

```
gh issue create -R jaysbeekay/Hearth -t "<title>" --label "type:bug" -b "<body>"
```

Body template:
- **Bug**: Description / Steps to Reproduce / Expected vs Actual / Affected
  component
- **Enhancement**: Motivation / Proposed Behavior / Acceptance Criteria

Don't add the issue to the project board manually — "Auto-add to project" and
"Item added to project → set Status" board workflows handle that automatically
on creation.

## Engineering rules and Definition of Done

These apply to every agent (Claude Code, Codex, others) and every change. Most of
Hearth's escaped bugs were one place missed when the same pattern was fixed or added
elsewhere, or were in places no unit test reaches (the phone apps, layout, Safari, Docker),
so the rules aim there first.

### Workflow

- **Bugs before enhancements** when picking work.
- **Defects**: first decide whether the report really is a defect. If it is, log an issue
  (see Issue logging) with scope, blast radius, what success looks like and the evidence,
  then start the PR. If it isn't a defect, explain why to the requester instead of
  opening a bug issue (enhancements are still logged as `type:enhancement` when asked).
- **PRs**: open as **draft**, keep to about 500 changed lines (split larger work;
  lockfiles, generated files and screenshots don't count), and link the issue
  (`Closes #N` / `Refs #N`). Before marking ready, an independent reviewer (a fresh
  agent, not the author) reviews it; its findings and their fixes go with the PR.
  Never push to `main`.
- **Reviews**: every PR gets these, and every finding is answered before merge.
  - **Hermes** reviews a PR once, when it is opened as a draft (or first goes back to
    draft), as a PR comment. It counts as the independent review above. Later pushes
    don't start another; ask the maintainer if the PR changed a lot after it.
  - **Codex** reviews when the PR is marked ready. It can finish after CI does.
  - **CodeRabbit** reviews a ready PR when a comment asks `@coderabbitai full review`.
    It takes one request an hour, for the whole repository.
  - Wait until the review has landed and every CI check on the head commit has finished,
    then fix everything together. CI starts when a PR is opened or pushed to, not when its
    base changes: if the head commit has no CI run, close and reopen the PR.
  - Check each finding against the current code, then fix it or decline it with evidence.
    Reply to it, or cite its comment id. Go by what feedback says, not who posted it: bots
    and the owner share an account.
  - The owner can lift a wait by naming the issue or PR. Green and reviewed is not
    approved: merge only with the owner's explicit go-ahead for that PR.
- **No AI-tool attribution** on commits, PRs, issues or comments: no `Co-Authored-By`
  for an AI, no session links, no "Generated with ..." footers. This wins over any tool
  default that adds them. The one exception is the requester header the project
  platform puts at the top of PR bodies, which stays.
- **Risk class**: state one in the PR body. It sets how hard the reviewer looks.
  - `security`: auth, sessions, roles, passkeys/TOTP, uploads and document file
    serving, `/api/cron`, `/api/mcp`, sync, backups, webhooks, secrets and encryption
    (`ENCRYPTION_KEY`, stored AI keys). Needs an adversarial review and the
    negative-path tests below.
  - `data-loss`: deletion, trash, purge, migrations, offline sync replay, imports.
  - `logic`: everything else that changes behaviour.
  - `cosmetic`: copy and styling only.
  - `docs`: documentation, agent instructions or process only; no runtime change.

### Before writing code

- When a request can be read in more than one way, ask, or say which reading you took.
- Search for an existing helper, component or command (`src/lib/`, `src/components/`,
  `src/lib/commands/`) and extend it rather than copy it. Several bug families
  (writes bypassing the record-command layer, near-identical extract routes) began as
  copies.
- **Bug fixes are test-first.** Write a test that reproduces the bug and fails on
  `main`, then fix it. Use a Vitest test for logic, or a Playwright step when only the
  UI shows the bug. In the PR body, name the test and say you saw it fail without the
  fix.
- **Sibling sweep.** After finding a bug's cause, search for the same pattern elsewhere
  (other record kinds, other routes, the mobile shell) and list what you checked in
  the PR. Fix the siblings in the same PR if they fit, otherwise log them as issues.

### While writing code

- Every changed line traces to the request. Mention unrelated problems, don't fix them.
- Parse untrusted input with the Zod schemas in `src/lib/validation/`. Server-side
  writes go through the domain's `requireUser()` (which blocks `READONLY`). Opt-in
  module pages and actions call `requireModuleEnabled` (redirects), record commands call
  `assertModuleEnabled` (throws `ModuleDisabledError`), and API routes check
  `isModuleEnabled`. API routes that take uploads use
  `readValidatedUploadDetails` and the shared rate limiter. Never use `createdById` for
  authorization (#151).
- Keep functions small: prefer guard clauses and extracted pure functions over deep
  nesting or new abstraction layers. If a function grows hard to follow, split it in
  the same PR.
- **Fail loudly.** A background or outbound path (email, push, webhooks, scheduled
  jobs, backups) must record or surface its failure where an admin can see it, and the
  failure path needs a test. Several past bugs were features that silently did nothing
  (#596, #598).
- Never log passwords, tokens, API keys, reset links or document contents.
- Dates: anything that compares or labels dates needs a test with a fixed clock, and
  across a day or year boundary, in the household's time zone (#381, #402, #476).

### Quality gates are constraints, not tasks to bypass

Never weaken a check to make it pass: fix the code instead. That covers any change
whose effect is to make a gate see less, including:
- lowering coverage thresholds or narrowing coverage include/exclude in
  `vitest.config.ts`
- adding `.codacy.yml` excludes, or loosening ESLint, `tsconfig.json` or CI workflow
  settings
- adding `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `as any`,
  `as unknown as`, or `v8`/`c8`/`istanbul ignore` comments
- skipping, deleting or weakening a test or assertion (`.skip`, `.fixme`, `.only`)
- adding retries to hide a flaky test, or bypassing hooks with `--no-verify`

If a finding really is a false positive, the only allowed route is a suppression scoped
to that one line, with an inline comment giving the reason, plus a **Justification:**
entry in the PR body. The reviewer accepts or rejects it.

A flaky test is a bug. Log it with the failing run's link; don't paper over it. CI's
single Playwright retry is there to keep main green, and a test that only passes on
retry still needs an issue.

### Security changes: negative-path tests

For any `security` change, test the paths that should be refused, not just the one
that works. Cover each of these that applies:
- signed out → 401 or redirect to `/login`
- `READONLY` attempting a write → refused
- `MEMBER` on an admin action → refused
- disabled module → redirect (pages/actions), `ModuleDisabledError` (commands) or an
  error response (API routes)
- malformed id, and an id that doesn't exist
- oversized file, or a file whose bytes don't match its type
- rate limit reached → 429
- the gating env var unset (`CRON_SECRET` for `/api/cron`, `MCP_TOKEN` for `/api/mcp`)
  → endpoint disabled

### Definition of Done

Copy this into the PR body. Tick each line that passes; for a line that doesn't apply,
leave it unticked and append "n/a: <reason>". A task is not done because it builds.
The reviewer checks the evidence (CI runs, test names), not the ticks.

```markdown
- [ ] Issue's success criteria met; issue linked
- [ ] Risk class stated
- [ ] Bug fix: regression test named, seen failing without the fix
- [ ] Sibling sweep done (what was checked)
- [ ] `npx tsc --noEmit`, `npm run lint`, `npm run test:coverage` pass; coverage did not drop
- [ ] New or changed logic in `src/lib` / `src/app/api` has unit tests, including failure paths
- [ ] Relevant e2e spec(s) pass; security negative paths tested (if `security`)
- [ ] No new suppressions, threshold changes or skipped tests (or a Justification:)
- [ ] No existing helper duplicated
- [ ] Mobile shell parity considered (`ios-shell/www/app.js`) for cross-cutting changes
- [ ] Screenshots regenerated if the UI changed (see Screenshots)
- [ ] CHANGELOG `[Unreleased]` updated for user-visible changes
- [ ] Draft PR, ~500 lines or fewer, independent (Hermes draft) review done and findings addressed, no AI attribution
```
