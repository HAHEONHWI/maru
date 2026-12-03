# Contributing to Maru

Thanks for your interest! Maru is pre-alpha and has one maintainer. Issues and pull requests are welcome.

## Feedback

Questions, ideas, and first impressions go to [GitHub Discussions](https://github.com/chaeyn/maru/discussions). Bugs and feature requests go to [GitHub issues](https://github.com/chaeyn/maru/issues/new/choose) (bug, feature, and task templates).

## Find something to work on

Look for issues labeled [`good first issue`](https://github.com/chaeyn/maru/labels/good%20first%20issue): small and clear. [`help wanted`](https://github.com/chaeyn/maru/labels/help%20wanted) marks larger ones. Comment on the issue before you start, so two people do not do the same work.

## Install Maru

To use Maru, not change it: `curl -fsSL https://maru.chaeyn.com/install.sh | sh -s -- --server --service` installs the server, `curl -fsSL https://maru.chaeyn.com/install.sh | sh` installs the desktop app, and the stable DMG is on the [latest release](https://github.com/chaeyn/maru/releases/latest). To run your own build, see [From a checkout](docs/install.md#4-from-a-checkout).

## Set up

Node 24 or newer (`.nvmrc`) and the npm version in `packageManager` of `package.json`. Then:

```sh
npm ci
npm run check                          # the same checks as CI, fail-fast
npm run dev -w @chaeyn/maru-desktop    # the desktop app with hot reload
```

`npm test` runs the full test suite; `npm run check` runs only the tests your change affects (`npm run test:changed`). On Linux, if Electron stops with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755. Background runs and lasting terminals need tmux on each runs location ([spec 0022](docs/specs/0022-required-tools-setup.md)).

## Workflow

1. **Fork** the repository and clone your fork.
2. **Pick or open an issue.** Every pull request links to one.
3. **Spec first.** A non-trivial feature starts with a spec in `docs/specs/`. Architecture decisions get an ADR in `docs/adr/`.
4. **Branch** as `type/short-description`, for example `feat/assistant-panel`.
5. **Commit** with [Conventional Commits](https://www.conventionalcommits.org/): `feat(desktop): …`, `fix(server): …`, `docs: …`. Types and scopes: [commit-titles skill](.claude/skills/commit-titles/SKILL.md).
6. **Run `npm run check`** and open a pull request to `main` with the template. Paste the command and its result. The PR title follows Conventional Commits too; it becomes the merge commit and a changelog line. Every pull request, forks included, gets the `PR checks` workflow: `npm run check` on a GitHub-hosted runner. The full test suite and the desktop builds run on the maintainer's own runners and never run code from a fork pull request. AI agents also follow [AGENTS.md](AGENTS.md) and [docs/agent-pr-hygiene.md](docs/agent-pr-hygiene.md).
7. **Merging.** `main` is protected and the maintainer merges. Pull requests land as merge commits.

## Privacy: never commit personal data

Maru is a public repository. Do not commit:

- Real names, email addresses, phone numbers, postal addresses, account IDs.
- Tokens, keys, passwords, cookies, OAuth grants.
- IP addresses and hostnames of the maintainer's or any user's machines and domains.
- Chat or assistant exports, memory/profile files, migrated notes.
- Screenshots of real apps or accounts, including reference screenshots.

Keep private material in a private directory outside the repo and never reference its real path. Use synthetic fixtures in tests and describe references in words. See [AGENTS.md](AGENTS.md#privacy-rule-read-first).

## Labels

- `type:*` — bug, feature, task, docs, chore
- `area:*` — assistant, desktop, web, ios, notes, calendar, sync, infra, docs
- `priority:*` — p0 (now), p1 (this milestone), p2 (later)

## Code borrowed from other projects

Record it in `docs/PROVENANCE.md` with source repo, path, commit, and license or permission. Apache-2.0 or other notice-bearing code also needs its notices in `THIRD_PARTY_NOTICES.md`.

## Releases (maintainer)

This section and the two below describe what the maintainer does to ship a build. They need the repository's signing secrets and release bucket, so contributors do not need them.

The release-day order for v0.1.0, and the checklist for every release after it, is [docs/releasing.md](docs/releasing.md).

Releases are cut on demand, usually when a milestone is done or a fix needs to ship.
To start one, run the `release-please` workflow from the Actions tab (Run workflow, enter
the version or leave it empty) or `gh workflow run release-please.yml [-f version=X.Y.Z]`. It opens or refreshes the release PR from the
Conventional Commits on `main`; ordinary merges to `main` do not open release PRs.
Versions stay on the `0.x` line while pre-1.0: `feat` bumps minor, `fix` bumps patch.
Merging the release PR tags `vX.Y.Z` and updates `CHANGELOG.md`.
The same PR also bumps workspace `package.json` / `package-lock.json` versions
(`apps/desktop`, `packages/memory-import`, `apps/server`, and the server's
`@chaeyn/maru-memory-import` dependency) via
`extra-files` in `release-please-config.json`, so electron-builder asset names
match the tag.
Ship `1.0.0` only by explicit decision (run the workflow with version `1.0.0`).

### Desktop update channels

Maru follows the common Electron-style channel split. release-please only
produces Stable `X.Y.Z` tags. Opt-in feeds use SemVer prerelease labels:

| Channel | Version | Feed | Workflow |
|---|---|---|---|
| Stable | `X.Y.Z` | `desktop/0/latest` | `desktop-build` on a release tag |
| Beta | `<base>-beta.N` (base: next minor, or next patch once Stable shipped it) | `desktop/0/beta` | `desktop-beta-build` (manual dispatch) |

At the same base version, SemVer orders `X.Y.Z-beta.N` < `X.Y.Z`. The in-app
updater keeps `allowDowngrade=false`, so Beta never installs an older Stable.
Settings → Updates offers Stable / Beta. `install.sh` accepts
`MARU_CHANNEL=stable|beta`. Each publish writes `support.json` next to `latest-mac.yml`.
`minSupported` comes from `release-floor.json` unless that release's body has a
line `minSupported: X.Y.Z`, which applies to that publish only.
Details: [docs/specs/0014-desktop-auto-update.md](docs/specs/0014-desktop-auto-update.md)
and [docs/specs/0045-shared-release.md](docs/specs/0045-shared-release.md).

### Desktop Mac packaging

- **Dev / dogfood** (`npm run dist:mac:dev`, or the same script via `-w @chaeyn/maru-desktop`): always recompiles (deletes `apps/desktop/out/` first), Developer ID **sign only**, notarization off. Writes `apps/desktop/release/Maru-<version>-arm64-mac.zip`, `Maru-<version>-arm64.dmg`, and `apps/desktop/release/mac-arm64/Maru.app`. Installs via `curl | sh` carry no quarantine flag, so Gatekeeper does not require notarization; signing keeps a stable Keychain identity for `safeStorage` and device pairing. A non-notarized zip downloaded in a browser is blocked by Gatekeeper.
- **Release / tagged** (`npm run dist:mac -w @chaeyn/maru-desktop` and CI `desktop-build`): always recompiles the same way, then **sign + notarize**. `desktop-build` fails if the Apple secrets are missing.
- **CI Mac runners:** `desktop-beta-build` and `desktop-build` use the self-hosted Apple Silicon labels `maru-mac` / `maru-ci` as configured today. Setup and security notes: [docs/self-hosted-mac-runner.md](docs/self-hosted-mac-runner.md).
- **CI Linux runner:** the `check` job in `ci.yml` runs on `[self-hosted, Linux, X64, maru-ci-linux]`: [docs/self-hosted-linux-runner.md](docs/self-hosted-linux-runner.md).

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
