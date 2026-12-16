# Running Cadence on Spacefast (plan)

Status: plan, approved direction (owner, 2026-12-16). Nothing here changes the
Firebase build. The school copy and AI Studio keep working as they do today.

## Goal

Run a second copy of Cadence on Spacefast with no Firebase at all, for the
Parallax Labs team. The same React code builds either way:

- **Firebase build** (default): unchanged. Google sign-in popup, Firestore,
  `firestore.rules`, `npm run deploy:prod`.
- **Spacefast build**: the same screens, talking to a small server on Spacefast
  that stores the same documents in its own database.

## How the switch works

The app only uses a small part of the Firebase SDK. Counted on `main` at
91b874b:

| Firebase call | Uses |
| --- | --- |
| `serverTimestamp` | 133 |
| `updateDoc`, `setDoc`, `getDoc`, `deleteDoc` | 35, 27, 30, 26 |
| `writeBatch` | 32 |
| `onSnapshot` | 25 |
| `getDocs`, `query`, `where` (`==`, `in`), `orderBy`, `limit` | 16, 7, 6, 2, 2 |
| `runTransaction`, `collectionGroup`, `startAfter` | none |
| `firebase/auth` | `onAuthStateChanged`, `signInWithPopup`, `signOut`, `User` |

So the Spacefast build swaps three modules at build time instead of editing
the app:

- `firebase/app`, `firebase/auth`, `firebase/firestore` are aliased in
  `vite.config.ts` to `src/backend/spacefast/*` when `VITE_BACKEND=spacefast`.
- Those files implement the same functions with the same shapes, backed by
  HTTP calls to the Space's server.
- No component or `kanbanService.ts` change is needed for the switch itself.
  AI Studio keeps editing the normal Firebase code; every screen change reaches
  both builds.

Nothing is aliased in the default build, so a Firebase build is byte-for-byte
what it is today.

## Server (Spacefast app)

Proven in a throwaway test Space on 2026-12-16 (all checks passed): nested
boards, change detection in under one second, cookies, outbound calls to Google.

- **Storage:** one documents table: `path` (for example
  `boards/abc/tasks/xyz`), `parent` (collection path), `id`, `data` (JSON),
  `seq` (global change counter), `deleted`. Server timestamps are filled in on
  write.
- **API:** one route for reads (`get`, `list` with `==`/`in` filters, order,
  limit), one for batched writes (all or nothing, like `writeBatch`), and one
  for changes since a sequence number.
- **Live updates:** each `onSnapshot` listener is served by a shared poll
  (about every 2 seconds, faster while the tab is active) that asks for changes
  since the last sequence number and re-runs only the affected listeners.
- **Access rules:** the checks in `firestore.rules` are ported to server code
  that runs before every read and write, with the same helpers (admin,
  whitelist, board roles, custom roles). The rules tests in
  `firestore.rules.test.ts` are the checklist: each case gets a server test.
- **Sign-in:** the same pattern as Equity Picks. The page shows Google's
  "Sign in with Google" button, a server Worker checks the ID token with
  Google (`oauth2.googleapis.com/tokeninfo`), requires a verified email, then
  creates a session and sets an HttpOnly cookie. The auth shim reports the user
  with the same fields the app reads from a Firebase `User`.
- **Settings:** admin email, allowed domain and Google client ID are Space
  variables, never committed.

## Moving boards

Cadence already exports and imports boards as JSON (`boardExport.ts`,
`boardImport.ts`). Move only the owner's own boards this way. Student data on
the school copy stays where it is.

## Steps

1. Server: documents table, read/write/changes routes, sessions, Google
   sign-in, on a private test Space.
2. Shims: `src/backend/spacefast/{app,auth,firestore}.ts` and the
   `VITE_BACKEND` alias. `npm run lint` and `npm run build` pass for both
   builds.
3. Rules port, checked against the existing rules test cases.
4. Owner adds `cadence.parallax-labs.org` as an authorized origin on the Google
   sign-in client; attach the domain; import boards.
5. Claude reads and writes boards through the Spacefast database tools for the
   shared task board.

## Risks

- **Rules port:** the biggest piece and where a mistake would leak data. It
  ships behind the private test Space until every rules test case passes.
- **Polling vs. live push:** fine for a team, checked at about 0.4 s per poll.
  Revisit if a class of 30 uses one board.
- **SDK drift:** if new code uses a Firebase call the shim lacks, the Spacefast
  build fails at build time, not silently. CI builds both.
