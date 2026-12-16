# Instructions for AI coding assistants (Gemini, Claude, and others)

This is the single shared rulebook for every AI assistant that edits this repo.
Tool-specific entry files ([CLAUDE.md](CLAUDE.md), [GEMINI.md](GEMINI.md)) only
point here and add a few notes for that tool. If you learn something every
assistant should know, add it **here**, not to an entry file.

Cadence is a Vite + React single-page app. The browser talks directly to Firebase
Authentication (Google sign-in) and Cloud Firestore. There is no backend server.
All access control lives in `firestore.rules`; the intended behavior is specified
in `security_spec.md`.

## Two assistants, one repo

The owner works on this repo from two sides:

- **Google AI Studio / Gemini** (where the app started), which syncs with GitHub.
- **Claude Code**, which pushes straight to `main`, one commit per task with a brief but complete message (owner, 2026-12-16).

GitHub `main` is the source of truth. Neither tool's local copy is. Follow these
rules so one assistant never silently undoes the other's work:

1. **Start from the latest `main`.** Before editing, make sure your copy matches
   GitHub `main`. If you cannot confirm that, say so to the owner before making
   changes. A stale copy pushed over `main` is the main way work gets lost here.
2. **Check the rules build marker first.** Line 2 of `firestore.rules` carries a
   build marker (`2026-12-09-r3`, `r4`, ...). If your copy's number is lower than
   the one on GitHub `main`, your copy is stale: stop and sync before editing.
3. **Do not revert changes you did not make** unless the owner asks. If code
   looks wrong or unused, ask or leave a note in the PR / commit message instead
   of deleting it. Read `git log` for a file before reworking it.
4. **Keep changes small and focused**, one concern per commit or PR, so the other
   assistant (and the owner) can review and build on them.
5. **Write commit messages in Conventional Commit style**, as the history already
   does: `feat(ui): ...`, `fix(rules): ...`, `docs: ...`, `chore: ...`.
6. **Leave a handoff note** in the PR description or commit body when you stop
   mid-task or change something the other tool relies on: what changed, what is
   unfinished, and how you verified it (tests, lint, build).
7. **Give the owner console merge commands with every pull request.** The
   owner merges from the terminal, not the GitHub website. When you open a PR,
   reply with the PR link and these commands, with the real branch name and PR
   number filled in:

   ```
   # Option A: GitHub CLI (if gh is installed and signed in)
   gh pr merge <number> --merge

   # Option B: plain git
   git checkout main
   git pull origin main
   git fetch origin <branch>
   git merge --no-ff origin/<branch>
   git push origin main
   ```

   GitHub marks the PR as merged once its commits reach `main`. If the merge
   reports a conflict, tell the owner to run `git merge --abort` and ask the
   assistant to update the PR, rather than resolving it by hand.
8. **Never force-push to `main`** or rewrite shared history.
9. **Do not remove AI Studio scaffolding.** These look unused or odd but AI Studio
   needs them:
   - the `DISABLE_HMR` handling and the `copy-unbundled-src-assets` plugin in
     `vite.config.ts`
   - `metadata.json`
   - the `firebase-applet-config.json` loader in `src/lib/firebase.ts` (the file
     itself is gitignored and injected by AI Studio)
   - the `@google/genai` and `express` dependencies in `package.json`
10. **Update this file** when you add a command, a convention, or a hard-won
   lesson. Both assistants read it.

## This repo is public

Never commit secrets, API keys, `.env` / `.env.local` files,
`firebase-applet-config.json`, `.firebaserc`, student data, rosters, or new
personal or school details (names, emails, domains). Use placeholders such as
`teacher@school.example` in docs and tests.

The bootstrap admin email and the school domain live only in the owner's
gitignored `.env.local` (`VITE_BOOTSTRAP_ADMIN_EMAIL`, `VITE_SCHOOL_DOMAIN`; see
`.env.example`). The app reads them from `import.meta.env` via
`src/types/kanban.ts`. `firestore.rules` is a template with the placeholders
`__BOOTSTRAP_ADMIN_EMAIL__` and `__SCHOOL_DOMAIN_REGEX__`; never replace them with
real values. `npm run rules:build` writes the filled-in `build/firestore.rules`,
which is what `firebase.json` deploys.

## Commands

| Task | Command |
| --- | --- |
| Install | `npm install` |
| Dev server (port 3000) | `npm run dev` |
| Type check ("lint") | `npm run lint` |
| Production build | `npm run build` |
| Rules tests + expression headroom | `npm run test:rules` (setup in [Firestore rules](#firestore-rules-required-workflow) below) |
| Fill rules template from `.env.local` | `npm run rules:build` (part of `deploy:prod`) |
| Deploy (owner only) | `npm run deploy:prod` |
| Spacefast build: type check, build, rules tests (no emulator) | `npm run lint:spacefast`, `npm run build:spacefast`, `npm run test:rules:spacefast` (see [docs/spacefast-port.md](docs/spacefast-port.md)) |

Before handing off any code change, `npm run lint` and `npm run build` must pass.
GitHub Actions (`.github/workflows/checks.yml`) runs lint, build and
`npm run test:rules` on every pull request and push to `main`. It never deploys.
Check that it is green before the owner merges.

## Where things are

| Path | What it is |
| --- | --- |
| `src/App.tsx` | App shell and most top-level state (large file) |
| `src/components/` | React UI (modals, Kanban columns, task cards, admin page) |
| `src/components/lazy.tsx` | On-demand loading for modals; import modals from here in `App.tsx` to keep the first download small |
| `.github/workflows/checks.yml` | CI: lint, build, rules tests on every PR (no deploy) |
| `src/lib/kanbanService.ts` | Every Firestore read and write the app makes |
| `src/lib/firebase.ts` | Firebase setup (applet config file or `VITE_FIREBASE_*` env) |
| `src/types/kanban.ts` | Shared types, roles, and permission constants |
| `src/lib/blocked.ts` | Blocked flags: weekday age, 24-hour escalation, notification and stats logic (all client-side) |
| `src/lib/prerequisites.ts` | Prerequisite links, loop check, and the board's gate column check |
| `src/lib/checklist.ts` | Who may tick an assigned checklist item; per-member item titles |
| `src/lib/themePalette.ts`, `src/lib/themeEffects.ts` | Curated color themes (device-only) and UI Effects (glass, neon, embossed, grain, matte; saved on the user profile). Effect styles live in `src/index.css` under `data-cadence-effect` |
| `firestore.rules` | All access control, as a template (large; see the limit below) |
| `scripts/build-rules.mjs` | Fills the rules template into `build/firestore.rules` for deploy |
| `firestore.rules.test.ts` | Emulator tests for the rules |
| `security_spec.md` | Intended access model; rules must match it |
| `firebase-blueprint.json` | Firestore data model description |
| `docs/` | Incident write-ups and the owner's [AI handoff guide](docs/ai-collaboration.md) |

## Current state (handoff, 2026-12-10)

Read this first if you are picking the repo up cold. Check `git log` for anything newer.

- **Rules build marker: `2026-12-10-r14`.** If your copy shows a lower number, it is stale.
- **Merged so far:** PRs 1-4 (rules expression-limit fix, chat delete fix, build marker,
  AI docs), 5-6 (shared AI rules, console merge commands), 7 (`.env.local` config,
  rules headroom script, activity log, PR links, @mentions, sprints + story points,
  lazy modals, CI), 8 (Windows deploy fix, stale-cache fix), 9 (blocked flags and
  prerequisites), 10 (WebP backgrounds), 11 (prerequisite gate in rules, r11),
  12 (Black Glass theme, UI Effects, r12), and the PR that adds this section
  (blurple Black Glass, Embossed effect, r13).
- **Checklist assignees (r14):** checklist items can belong to one board member
  (`subtasks.assigneeId`), set by people who can assign tasks. Only that member,
  the task's assignee or reviewer, or a manager can tick an assigned item
  (`canTickSubtask` in `src/lib/checklist.ts` mirrors the rule). Assigning drops a
  note in the member's inbox, `users/{uid}/notifications/{subtaskId}`, which the
  bell's Mentions tab shows. That inbox is the only place one user writes into
  another user's area; keep its create rule tied to a real assignment.
- **Owner setup:** the owner deploys from Windows with `npm run deploy:prod` after
  `git pull` on `main`. Their gitignored `.env.local` holds the `VITE_FIREBASE_*`
  values plus `VITE_BOOTSTRAP_ADMIN_EMAIL` and `VITE_SCHOOL_DOMAIN` (see
  `.env.example`). Scripts must work on Windows paths (`scripts/build-rules.mjs`
  was fixed for this in PR 8).
- **Appearance:** curated color themes and fonts are saved per device
  (localStorage). UI Effects (none, glass, neon, embossed, grain, matte) are saved
  on `users/{uid}.effect`, so they follow the student. Effect styles are plain CSS
  in `src/index.css` keyed on `html[data-cadence-effect]`; adding an effect means
  updating `UI_EFFECTS`, the rules enum, the emulator test, and
  `firebase-blueprint.json` together. Keep blur off individual cards (Chromebook
  performance) and keep blocked cards' red ring (`[data-blocked='true']`).
- **App-only behavior** is listed in
  [Things the app enforces](#things-the-app-enforces-not-only-the-rules): blocked
  escalation is computed client-side, and loops longer than two tasks are only
  refused by the app (rules cap prerequisites at 5 because of Firestore's 10-read limit).
- **Known loose ends:** see the owner's list in
  [docs/ai-collaboration.md](docs/ai-collaboration.md#loose-ends-and-ideas).

## Firestore rules: required workflow

1. **Run the emulator tests before and after any change to `firestore.rules`.**
   Do not guess at permission errors. The emulator prints the exact reason a
   request was denied (for example, the 1,000-expression limit).

   ```
   npm install --no-save --legacy-peer-deps firebase-tools @firebase/rules-unit-testing tsx
   npm run test:rules
   ```

   `test:rules` runs `firestore.rules.test.ts` and then `scripts/rules-headroom.ts`,
   which measures how much of the 1,000-expression budget the heaviest task writes
   leave free and fails below a minimum. Both read the rules template and fill the
   placeholders with test values.

   Requires Java (JDK 21+). `--legacy-peer-deps` avoids a peer-dependency
   conflict with the app's `firebase` version. The run must exit with code 0.
   Every `assertSucceeds` and `assertFails` in `firestore.rules.test.ts` must hold.

   If your environment cannot run Java or the emulator (for example, inside AI
   Studio), say so to the owner and do not change `firestore.rules` there.
   Hand the rules change to an environment that can run the tests.

2. **Bump the build marker on line 2 of `firestore.rules`** (`r3` → `r4` …) with
   every rules change. Never commit or deploy a lower number: that means the
   file came from an older copy and would undo fixes.

3. **Keep rules under Firestore's 1,000-expression-per-request limit.**
   - Bind repeated values once with `let` inside a function (affected keys,
     `get()` results, `request.resource.data`, `resource.data`).
   - Never call `request.resource.data.diff(resource.data).affectedKeys()` more
     than once per rule. Compute it once and pass it to helpers.
   - On update, validate only the fields that changed.
   - Group task update keys (see `security_spec.md` section 3). A new task field
     gets its own group instead of joining the big edit group.
   - Check `npm run test:rules` headroom output before and after; do not let a
     case drop below the minimum.
   - When a request is **denied**, the emulator's explanation may also say
     `maximum of 1000 expressions` because it explains every branch. That is
     expected for denials. For **allowed** writes it is a real failure.
   - When a rule exceeds the limit, Firestore returns a generic
     `Missing or insufficient permissions`. It looks like a role bug but is not.
     The emulator output says `maximum of 1000 expressions`.

4. **Add a regression test** to `firestore.rules.test.ts` for any permission bug
   you fix, with realistic payloads (as the app's code in
   `src/lib/kanbanService.ts` actually sends them, including large tasks).

5. **Check the client code path, not just the rule.** One user action can make
   several writes (for example, `deleteTask()` deletes subtasks and chat messages
   before the task). Each write must be allowed.

6. **Change the app and the rules together.** If you add or rename a field the
   app writes, update `firestore.rules`, `firestore.rules.test.ts`, and
   `security_spec.md` in the same change, or the write will be denied in
   production.

## Board background images

Keep files in `src/assets/backgrounds/` small: WebP, about 1920px wide, quality
around 80 (roughly 300 KB instead of 6 MB PNGs). Converting an already-registered
background to another format is safe if the file name stays the same:
`canonicalBundledPath()` in `src/lib/boardBackgrounds.ts` maps the stored
`.png`/`.jpg` path to the new file, so no Firestore data needs to change.

## Things the app enforces, not (only) the rules

There is no server, so some behavior lives only in the browser. Keep it in mind
before "fixing" a missing rule:

- Blocked-card notifications and escalation (24 weekday hours) are worked out
  from task fields whenever someone has the app open. Nothing is written.
- Prerequisites: the rules enforce the gate (via `board.prereqGatedColumnIds`,
  which the app keeps in sync with the columns), the 5-link cap, self links and
  two-task loops. Longer loops are refused only in the app, because walking the
  graph would need more than Firestore's 10 reads per request.

## Deploy

Only the owner deploys. Assistants do not run `firebase deploy`.

The owner deploys with `npm run deploy:prod` after `git pull` on `main`. A
successful rules deploy prints `released rules firestore.rules to cloud.firestore`
and `Deploy complete!`. Line 2 of the rules in Firebase Console → Firestore →
Rules then shows the new build marker.

## Incident history

- [2026-12-09: task writes denied by the 1,000-expression limit](docs/incidents/2026-12-09-firestore-rules-expression-limit.md)
