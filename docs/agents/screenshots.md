# Regenerating screenshots

`docs/screenshots/*.png` (listed in `docs/screenshots/README.md`; a few are also in README.md)
must stay in sync with the UI. Whenever a change in this session materially
alters the visual appearance of a page that already has a screenshot (layout,
new fields/sections, restyling), or adds a page worth documenting, regenerate
the affected screenshot(s) before considering the change complete:

1. Spin up an isolated scratch SQLite DB + `next dev` instance — fresh DB,
   `npx prisma migrate deploy`, seed via the app's own setup/login flow, never
   the real `/data` DB.
2. Use Playwright (`playwright-core`, launched with `executablePath:
   process.env.PW_CHROMIUM_PATH`; without it, the browser from
   `npx playwright install chromium`) to drive the
   flow and capture the relevant page(s) at 1280x900.
3. Visually check each screenshot with the Read tool before replacing the
   existing file — don't trust the script ran correctly without looking.
4. Update the tables in `docs/screenshots/README.md` if a new page was added.
5. Clean up the scratch DB, dev server process, and any scratch scripts —
   nothing scratch should be committed.

Skip this for changes that don't affect page appearance (pure backend logic,
copy-only tweaks with no layout impact, etc.) — use judgement.
