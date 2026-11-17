# Self-hosted macOS runner for desktop CI

Maru’s desktop mac jobs (`desktop-dev-build`, `desktop-build`) prefer a
repo-registered self-hosted Apple Silicon runner when one is online and idle.
Otherwise they use GitHub-hosted `macos-latest`.

The probe is an Ubuntu preflight job that calls
`GET /repos/{owner}/{repo}/actions/runners` with an optional secret
`MAC_RUNNER_STATUS_TOKEN`. It never fails the workflow: a missing secret, API
error, offline runner, or busy runner all fall back to `macos-latest`.

## Labels

Register the runner with at least:

| Label | Purpose |
| --- | --- |
| `self-hosted` | Default Actions label |
| `macOS` | OS |
| `ARM64` | Arch (Apple Silicon) |
| `maru-mac` | Maru-specific selector used by the preflight |

The mac job’s `runs-on` becomes
`[self-hosted, macOS, ARM64, maru-mac]` when the probe finds an online, not-busy
runner that has `maru-mac`.

## Register the runner (launchd)

On the Mac that will build:

1. Install **Xcode Command Line Tools** (`xcode-select --install`) so
   `codesign`, `spctl`, and `xcrun stapler` work. A full Xcode.app is fine too.
2. Install **Node.js 24** (the version `setup-npm` expects). Do not rely on
   global `npm install -g` for CI; workflows use the repo’s
   `.github/actions/setup-npm` composite (Node 24 + `actions/cache` for npm and
   `node_modules`).
3. In the GitHub repo: **Settings → Actions → Runners → New self-hosted runner**,
   choose macOS ARM64, and follow the download / config commands GitHub shows.
4. When `config.sh` asks for labels, include `maru-mac` (plus the defaults).
5. Install the runner as a **launchd** service so it survives logout:

   ```bash
   # From the actions-runner directory GitHub told you to create:
   ./svc.sh install
   ./svc.sh start
   ./svc.sh status
   ```

   `svc.sh` writes a LaunchAgent/LaunchDaemon plist and loads it. Prefer a
   dedicated OS user that can unlock signing material only for the duration of
   a job (see Security below).

6. Confirm the runner shows **Idle** in the repo’s Runners page and that its
   labels include `maru-mac`.

Keep the working directory GitHub Actions uses free of leftover build trees;
the workflows delete `apps/desktop/out` and `apps/desktop/release` at the start
of each mac job.

## `MAC_RUNNER_STATUS_TOKEN`

The default `GITHUB_TOKEN` cannot list runners. Create a **fine-grained
personal access token** (or a machine account token) with:

- Resource: this repository only
- Permission: **Administration → Read** (required for
  `/actions/runners`)

Add it as a repository Actions secret named `MAC_RUNNER_STATUS_TOKEN`.

If the secret is missing or the API call fails, mac jobs use `macos-latest`.

## Security

Self-hosted runners are a persistent trust boundary.

- **Only trusted workflows on push / tag / `workflow_dispatch` / release.**
  Do **not** add `pull_request` (or `pull_request_target`) triggers that schedule
  work on the self-hosted Mac. Fork PRs can execute arbitrary code on the
  machine. The pick script also refuses `pull_request` / `pull_request_target`
  and forces `macos-latest` if those events ever appear.
- Signing: workflows write the App Store Connect `.p8` under `RUNNER_TEMP`, set
  `APP_BUILDER_TMP_DIR` so electron-builder’s temporary keychain lives there
  (not the login keychain), and delete key / keychain material in an `always()`
  step while restoring the previous keychain search list.
- Do not put long-lived Developer ID certs into the login keychain for CI; let
  `CSC_LINK` / electron-builder import into the temp keychain for the job. A
  developer machine used as the runner often still has the same identity in
  login — that is expected; CI must not rely on removing login from the
  keychain search list.
- Cache: `actions/cache` works on self-hosted runners for this repo; keep it.
  Treat the cache as non-secret build acceleration only.
- Concurrency group `maru-mac-runner` allows only one mac desktop build at a
  time so two workflows do not share the machine’s workspace.

## Signing by certificate hash (ambiguous Developer ID)

On a self-hosted Mac, electron-builder imports `CSC_LINK` into a temp keychain
and prepends that keychain to the user search list. The login keychain often
already has the same `Developer ID Application: …` common name. electron-builder
26 resolves the identity’s SHA-1 (`identityHash` in the log) but
`MacPackager.doSign` then calls `@electron/osx-sign` with `identity.name`, so
`codesign` receives `--sign "Developer ID Application: …"` and fails with
`ambiguous (matches … in <temp>.keychain and … in login.keychain-db)`.

Maru’s fix (still safe on GitHub-hosted `macos-latest`):

1. `scripts/ci-mac-signing-prepare.sh` materializes `CSC_LINK`, runs
   `scripts/ci-mac-signing-cert-hash.sh` (openssl PKCS#12 → leaf SHA-1), exports
   `CSC_NAME=<40-char hex>`, and prints
   `mac signing identity hash (CSC_NAME dry-run): …` (hash only, no secrets).
2. `apps/desktop/electron-builder.yml` sets `mac.sign` to
   `scripts/sign-mac-with-hash.cjs`, which calls electron-builder’s mac sign
   helper with that SHA-1 (preferring `CSC_NAME`) so `@electron/osx-sign` runs
   `codesign --sign <hash> --keychain <temp>`.
3. Cleanup still restores the pre-job keychain search list; the job never
   removes the login keychain from the search list to work around ambiguity.

`@electron/osx-sign` already prefers `identity.hash` when present; the custom
hook exists because electron-builder 26 overwrites the prepared hash with the
common name before invoking it.

## Remove the runner

On the Mac:

```bash
# From the actions-runner directory:
./svc.sh stop
./svc.sh uninstall
./config.sh remove --token <removal-token-from-github-ui>
```

In GitHub: **Settings → Actions → Runners**, remove the runner if it still
appears. Rotate or delete `MAC_RUNNER_STATUS_TOKEN` if it is no longer needed.
After removal, preflight falls back to `macos-latest` automatically.

## CI and development builds run only on the Mac

GitHub-hosted minutes are limited, so everything except tagged releases runs on
self-hosted Mac runners:

| Workflow | Runner | Fallback |
| --- | --- | --- |
| `ci.yml` (`check`), `pr-title.yml` | `[self-hosted, macOS, maru-ci]` | skipped: a small `mac-online` probe skips `check` while no `maru-ci` runner is online (development policy) |
| `desktop-dev-build.yml` (mac, manual only: `gh workflow run desktop-dev-build.yml`) | `[self-hosted, macOS, ARM64, maru-mac]` | none |
| `desktop-dev-build.yml` (Linux) | GitHub-hosted, `workflow_dispatch` only | n/a |
| `desktop-build.yml` (tags) | self-hosted when online (preflight), else `macos-latest` | GitHub-hosted |

Register two runner instances on the Mac (e.g. `~/actions-runner` with labels
`maru-mac,maru-ci` and `~/actions-runner-2` with `maru-ci`) so a CI run and a dev
build can run at the same time. Install `shellcheck` and `actionlint` with
Homebrew; `npm run check` uses them. Custom labels are declared in
`.github/actionlint.yaml`.

This is safe only while the repository is private (no fork pull requests). If it
becomes public, move `pull_request` workflows back to GitHub-hosted runners or
require approval for outside contributors first.
