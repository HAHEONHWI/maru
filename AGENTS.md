# AGENTS.md — rules for AI coding agents

These rules apply to every AI agent (Claude Code, Codex, Cursor, …) working in this repository.

## Privacy rule (read first)

**Never commit personal data.** This repository is public. Nothing below may appear in code, docs, tests, fixtures, commit messages, issues, or PR text:

- Real names, email addresses, phone numbers, postal addresses, account IDs.
- Tokens, keys, passwords, cookies, OAuth grants.
- IP addresses and hostnames of the maintainer's or any user's machines and domains.
- Chat or assistant exports, memory/profile files, migrated notes.
- Screenshots of real apps or accounts, including reference screenshots.

Private material lives in a private directory **outside the repo**. Never reference it by a real path in committed files; call it "a private directory outside the repo". Tests use synthetic fixtures only (e.g. `test-box`, `Test Person`, `example.com`). Describe references in words instead of committing them. If you find personal data already in the tree, remove it in a normal commit and tell the maintainer; do not rewrite git history.

## Before writing code

1. Read [docs/PRODUCT.md](docs/PRODUCT.md) and any spec in `docs/specs/` for the area you touch.
2. If no spec exists for a non-trivial change, write or update one first and get it reviewed in the PR.
3. Decisions that change architecture, storage, auth, or dependencies need an ADR in `docs/adr/`.

## While working

- Code has no comments except tool directives and the kept security notes.
- One logical change per commit, [Conventional Commits](https://www.conventionalcommits.org/) format (`feat(scope): …`). Types, scopes, examples, and how release-please reads merge commits: [.claude/skills/commit-titles/SKILL.md](.claude/skills/commit-titles/SKILL.md). No CI checks PR titles, so check yours before `gh pr create`.
- Work on a branch and open a PR linked to an issue. Never push to `main`.
- Before opening or updating a PR, follow [docs/agent-pr-hygiene.md](docs/agent-pr-hygiene.md) (labels on the PR, English title/body, real verification). Run `npm run check` (same steps as CI, fail-fast) and report the exact command and result in the PR. A PR gets `PR checks` (`npm run check` with the changed tests, or the full suite when the PR touches `.github/`, a `package.json`, or a Vitest config). `CI` runs the full suite on pushes to `main` and tags. Both workflows run the steps of `npm run check` as parallel jobs (`static`, `build`, four `test` shards); the final `check` job fails when any of them failed and is the required check. Every workflow runs on a GitHub-hosted runner; `scripts/workflow-runners.test.mjs` fails if a workflow names `self-hosted`.
- Maru Server replaced the OpenClaw Gateway ([ADR 0013](docs/adr/0013-replace-openclaw-with-maru-server.md), [spec 0027](docs/specs/0027-maru-server.md)). Never copy or patch OpenClaw source, and do not build features that depend on the Gateway. See PRODUCT.md §7.
- Code borrowed from the `lkh0310kr/workspace` design reference (or any other project) must be recorded in `docs/PROVENANCE.md` (source path, commit, what changed). Never copy the reference repo's vendored third-party bundles.
- Adding a dependency or copying third-party code requires updating `THIRD_PARTY_NOTICES.md` (run `npm run notices`) in the same PR.
- UI work follows [DESIGN.md](DESIGN.md) and updates it in the same PR. Build components in this repo on Radix Primitives; copy proven MIT or Apache-2.0 code only with provenance, and add a UI dependency only for a proven part that is hard to build.
- Use the existing `showToast` / `ToastHost` for transient errors and notices. Reuse the title-bar toast for composer action feedback. Use inline errors only for validation or recovery the user can perform in that field or section. Keep persistent state in its existing status component. Do not add an ad hoc toast, banner, or alert placement.
- After UI changes, run `npm run ui:audit` (every screen state x window size x theme in fake mode) and review the screenshots with the `ui-audit` skill (`.claude/skills/ui-audit/SKILL.md`). When a new screen, dialog, or panel ships, add it to `STATES` in `scripts/ui-audit.mjs`. Never push a branch that only holds screenshots or other images (for example `assets/*` or `docs/*-assets`) to this repository. Put PR screenshots in a secret gist or attach them to the PR on GitHub, and link them from the PR body.
- After changes to terminals, pane restore, the runs listing, or packaging, run `npm run e2e:terminal` (the production build, or a packaged app with `-- --app <executable>`). It needs tmux 3.2 or newer and a node-pty that loads, so it is not part of `npm run check`.
- After changes to Get started, New bot, pairing, or the first chat of a bot, run `npm run build` and then `npm run e2e:get-started`. It starts a real Maru Server and the real app in temporary folders with a local test model, and walks a new install from the first screen to the first reply. It opens an app window, so it is not part of `npm run check`.
- Check a change with the lightest check in "How to check a change" in [docs/releasing.md](docs/releasing.md): a UI change with `npm run dev -w @chaeyn/maru-desktop` on the Mac against the home server, a server-only change by updating the home server to the branch, installed-app behaviour (auto-update, Keychain, permissions) with `npm run mac:local`, which notarizes and uploads nothing. Never dispatch `desktop-beta-build` to check one change. A Beta needs a reason: several fixes to test together, or an installed app on several devices, at most once or twice a day.
- Peers update at different times (spec [0048](docs/specs/0048-joint-update.md#feature-lists)). A new protocol method, event kind, or device request is a feature, listed automatically from the dispatch and device-request tables; never maintain a list by hand. Desktop code calls the server only through the client in `main/server/client.ts`, which refuses a method the server does not list with `FeatureMissingError`; show it with the `UpdateNeeded` notice, never the raw `unknown method` text. A renderer screen checks first with `useServerFeature(method)`. Server code reaches a joined device only through `deviceAsks`, which refuses a request the device does not list. A feature PR adds a test against an old peer: a fake server or device without the method, asserting the notice (desktop) or the fixed sentence (server). Raise `minServer` only for a change that breaks the whole app.
- Server tests never use an agent CLI that is installed on the machine. `apps/server/vitest.config.ts` sets `MARU_ENGINE_GUARD=1`, and under it a search for an engine by name finds it only in the temporary folders, where a test puts its dummy CLI. A test that must run a real CLI is opt-in and runs with `MARU_ENGINE_GUARD=0`. Build a test `PATH` with `systemPath()` from `apps/server/src/test/system-path.test-util.ts` instead of writing `/usr/bin:/bin`, so tmux is found where Homebrew puts it.
- Never commit secrets, tokens, personal data, or migrated note contents. Use `.env.example` for configuration shape.
- Risky actions (sending mail, publishing, deleting, changing production) must go through the approval + audit path described in PRODUCT.md §4.

## Before you say "done"

- Run `npm run check` and report the exact command and result. That script is the local / Cursor stand-in for CI (shellcheck, actionlint, markdownlint, notices, case-collisions, lint, typecheck, changed tests + skills, build). Tools not installed locally are skipped with a message, not treated as failures.
- On Cursor Cloud Agent VMs, run `bash scripts/cloud-agent-setup.sh` first (Node 24, `npm ci` when the lockfile changed, pinned shellcheck/actionlint). Prefer Node from `.nvmrc` (`24`) and the `packageManager` field in `package.json`.
- Never claim a check passed if you did not run it. Say what was skipped and why.
- Update docs and CHANGELOG-relevant PR descriptions when behavior changes.
- If you opened a PR, re-read [docs/agent-pr-hygiene.md](docs/agent-pr-hygiene.md) and confirm labels, `Closes #…`, and the verification block match a recent similar PR.
