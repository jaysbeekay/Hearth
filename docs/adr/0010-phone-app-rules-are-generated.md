# The phone app's rules are generated from the server's

Standalone mode has no server, so the phone app needs Hearth's rules on the phone: what is Due, when a Reminder goes out, when a Snooze ends. The app's script, `ios-shell/www/app.js`, has no build step and can't import `src/`, so it kept copies typed by hand. Shared case files caught many differences, but a fix still had to be made twice. We decided that the rules in `src/lib` are the only source (#1204). `npm run build:shell-rules` bundles them into one plain script, `ios-shell/www/rules.js`, which the app loads before its own. This replaces the hand-ported copy described in ADR 0002, one rule area at a time.

## How it works

- **The script is committed**, and it is readable and the same on every run. Syncing the native projects needs no extra step, and a review shows what changed on the phone. CI generates it again and fails on any difference.
- **It holds only pure rules.** Generating fails if a rule, or anything it imports, leads outside `src/lib` (npm packages, Node built-ins and the database client included), or if the result uses a global that isn't part of JavaScript, such as `process` or `fetch`. A rule mixed with loading data moves into a module of its own first.
- **The reminder scheduler is a second script**, `ios-shell/www/reminders.js` (#1205), listed in `ios-shell/reminders.ts` and built by the same command. Both modes use `src/lib/phoneReminders.ts` to set, replace and cancel Reminders. It isn't a pure rule, because it waits for the phone with a timer, so it stays out of `rules.js`. A timer is the one extra thing it may use: the app passes in the notifications plugin and its storage.
- **The app passes in what differs.** `app.js` turns its stored rows into the records the rules expect, and gives them "today" on the phone and the phone's default Reminder thresholds.
- **It is a separate file with no `eval`**, so it fits a Content Security Policy that allows only the app's own scripts (#1201).
- **Its syntax is for Android WebView 93 and iOS 17** (#1199, #1195).

## Considered Options

- **Keep the copies and rely on the shared case files** (the status quo). Rejected: a case file only catches a difference someone thought to write a case for.
- **Give `app.js` a build step too.** Rejected: it is a much larger change, and the file that ships would no longer be the one people read and edit.
- **Generate the script when the native projects are synced, without committing it.** Rejected: a forgotten step would ship old rules, and reviews wouldn't see the change.

## Consequences

- A change to a shared rule is one edit plus one command. The case files stay. Once `app.js` uses a generated rule in place of its copy, they show that the app loads the rule and gives it the right input.
- An esbuild update can change the script without any rule changing. Generate it again in the same pull request.
- The rules for which `http://` addresses may be opened stay as three copies (ADR 0008), since the Swift and Java ones can't load a script.
