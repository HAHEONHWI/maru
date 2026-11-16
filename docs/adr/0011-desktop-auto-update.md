# 0011. Desktop auto-update via electron-updater

- Status: accepted
- Date: 2026-11-16
- Issue: #147
- Related: ADR [0003](0003-desktop-toolchain.md), spec [0007](../specs/0007-one-line-installer.md), PRODUCT.md §13.1

## Context

M2 expects the owner to use Maru as the daily desktop app. Installs today come from `install.sh` or a DMG/AppImage on a GitHub Release; there is no in-app path to pick up a newer release. Spec 0007 left "Auto-update inside the app" out of scope for the one-line installer.

Targets that must update: macOS arm64 (zip required for Squirrel.Mac; DMG stays for first install) and Linux x64 AppImage. Release CI already attaches stable-named install assets; the updater also needs `latest-mac.yml` / `latest-linux.yml` and blockmaps on the same Release.

## Options

| Option | License | Fit | Cost |
| --- | --- | --- | --- |
| **electron-updater** (electron-userland) | MIT | Maintained with electron-builder; GitHub provider; AppImage + mac zip; differential downloads via blockmaps | One production dependency; private-repo auth needs a runtime token or a public repo |
| Electron `autoUpdater` (Squirrel.Mac / Squirrel.Windows only) | — | Built-in | No Linux AppImage; different feed format from our electron-builder artifacts |
| Custom GitHub Releases poller + replace binary | — | Full control | Reimplements signing checks, differential download, quit-and-install, and platform quirks |
| Keep `install.sh` only | — | Already shipped | Owner stays on an old build until they re-run the installer |

## Decision

1. **Depend on `electron-updater` with the GitHub provider.** It is the standard companion to electron-builder (already pinned in ADR 0003), supports mac zip and Linux AppImage, and publishes the `latest-*.yml` + blockmap shape our release workflow will upload. No other updater library is added.
2. **Publish config lives in `electron-builder.yml`:** `provider: github`, `owner: chaeyn`, `repo: maru`, `private: true`. Packaging writes `app-update.yml` into the app and emits `latest-mac.yml` / `latest-linux.yml` plus `.blockmap` files under `apps/desktop/release/`. CI keeps using `gh release upload` (not electron-builder `--publish`) so stable `install.sh` asset names stay unchanged; it also uploads the updater metadata and blockmaps.
3. **Skip updates in dev and unsigned builds.** Main only starts the updater when the app is packaged and the install is a release-shaped binary: macOS must verify as code-signed; Linux must be running as an AppImage. Unpackaged `electron-vite` sessions never check.
4. **Quiet UX.** Automatic checks (default on) download in the background. When a download finishes, the UI shows a one-line notice ("Restart to update") rather than a modal. Restart warns if assistant or workspace agent runs are still active. Settings → General exposes "Check for updates" and an automatic-check switch. Preference file: `updater-settings.json` in userData (main-owned, like cleanup).
5. **Private repository.** While `chaeyn/maru` is private, GitHub's API refuses anonymous release asset reads. electron-updater uses `GH_TOKEN` / `GITHUB_TOKEN` from the **process environment on the owner's machine** when `private: true` is set in the feed. That token must never be committed, written into `app-update.yml`, or baked into the binary. Alternatives the owner may choose later: make the repository (or a dedicated public releases repo) public, or supply a per-user token at runtime through a future signed-in path—not in this ADR. Until one of those is in place, update checks against the private repo fail closed with a clear status; `install.sh` already documents the same token env for downloads.

## Consequences

- `@chaeyn/maru-desktop` gains a production dependency on `electron-updater`; `npm run notices` updates `THIRD_PARTY_NOTICES.md` in the same PR.
- Release assets grow by updater YAML and blockmaps; stable DMG/AppImage names for `install.sh` do not change.
- Unsigned CI mac builds (no Apple secrets) package normally but the running app refuses to check for updates.
- Owners on a private repo need a local `GH_TOKEN` (read access to contents/releases) for in-app updates until the repo is public.
