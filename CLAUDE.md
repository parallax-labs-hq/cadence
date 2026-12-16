# Claude instructions

Read and follow [AGENTS.md](AGENTS.md) before changing anything. It is the
shared rulebook for Claude and Gemini / AI Studio, which both edit this repo.
Put rules that apply to every assistant there, not here.

The short version:

- Start from the latest GitHub `main`. Gemini / AI Studio may have pushed since
  your last look, so read `git log` before reworking a file.
- Before and after any `firestore.rules` change, run the Firestore emulator
  tests, and bump the build marker on line 2 with every rules change.
- Do not remove AI Studio scaffolding (listed in AGENTS.md) or revert changes
  you did not make.
- Run `npm run lint` and `npm run build` before handing off.
- The repo is public: no secrets and no new personal or school details.

Claude-specific notes:

- Push straight to `main`, no pull requests, one commit per task (owner,
  2026-12-16). Pull first, since AI Studio may have pushed. Write brief but
  complete commit messages: what changed, what is unfinished, how it was
  verified, because the next edit may come from AI Studio.
- Do not deploy. The owner runs `npm run deploy:prod`.
