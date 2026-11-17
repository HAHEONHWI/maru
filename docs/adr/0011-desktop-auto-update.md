# 0011. Desktop auto-update via electron-updater (R2 feed)

- Status: accepted
- Date: 2026-11-16
- Updated: 2026-11-17 (public R2 feed; repo stays private; Development channel)
- Issue: #147, #169
- Related: ADR [0003](0003-desktop-toolchain.md), spec [0007](../specs/0007-one-line-installer.md),
  spec [0014](../specs/0014-desktop-auto-update.md), PRODUCT.md §13.1

## Context

M2 expects the owner to use Maru as the daily desktop app. Installs and updates
must work while `chaeyn/maru` stays **private**. Serving binaries through the
GitHub Releases API would need a runtime `GH_TOKEN` on every machine (or making
the repo public). The owner already hosts a public Cloudflare R2 bucket
`maru-releases` at `https://releases.maru.chaeyn.com`.

Targets that must update: macOS arm64 (zip required for Squirrel.Mac; DMG stays
for first install) and Linux x64 AppImage. The updater needs `latest-mac.yml` /
`latest-linux.yml` and blockmaps next to those binaries.

People testing main day to day also need builds sooner than a full release.
That must stay opt-in so Stable installs never receive unfinished work.

## Options

| Option | License | Fit | Cost |
| --- | --- | --- | --- |
| **electron-updater + generic provider on R2** | MIT | Maintained with electron-builder; AppImage + mac zip; no GitHub auth | One production dependency; CI must sync artifacts to R2 |
| electron-updater + GitHub provider | MIT | Same updater | Needs `GH_TOKEN` on each install while the repo is private, or a public repo |
| Electron `autoUpdater` only | — | Built-in | No Linux AppImage |
| Keep `install.sh` only | — | Already shipped | Owner stays on an old build until they re-run the installer |

## Decision

1. **Depend on `electron-updater` with the generic provider.** Default feed URL:
   `https://releases.maru.chaeyn.com/desktop/latest`. No GitHub provider and no
   `GH_TOKEN` / `GITHUB_TOKEN` in the app, `app-update.yml`, or the repository.
2. **Publish config in `electron-builder.yml`:** `provider: generic` with that
   URL. Packaging writes `app-update.yml` and emits `latest-*.yml` + `.blockmap`
   under `apps/desktop/release/`. Dist scripts keep `--publish never`.
3. **Release CI uploads to R2 and still attaches GitHub Release assets.** On a
   release tag, `desktop-build` uploads mac zip/dmg (+ stable names + `.sha256`),
   Linux AppImage (+ stable names + `.sha256`), blockmaps, and `latest-*.yml` to
   `s3://maru-releases/desktop/<tag>/` and overwrites `desktop/latest/` via the
   S3 API (`https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`). Credentials are
   GitHub Actions secrets `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY` only (env, never committed). GitHub Release upload
   remains for humans browsing the private repo.
4. **Opt-in Development channel (issue #169).** A separate workflow
   (`desktop-dev-build`) on push to `main` (app-relevant paths only, concurrency
   cancel-in-progress) builds mac arm64 and linux x64, versions them
   `<next-minor>-dev.<github.run_number>`, and publishes only under
   `desktop/dev/` (plus `desktop/<version>/` for that build). It never writes
   `desktop/latest/`. Apple signing + notarization use the same secrets when
   present. The app Settings → Updates channel switches the generic feed between
   `desktop/latest` (Stable, default) and `desktop/dev` (Development).
   `allowDowngrade` stays false so Development → Stable waits for the next
   stable release instead of installing an older stable; Development sets
   `allowPrerelease` so `-dev.N` builds are accepted.
5. **`install.sh` reads the same public host.** Default channel
   `desktop/latest/`; `MARU_CHANNEL=dev` selects `desktop/dev/`; `MARU_VERSION`
   selects `desktop/<tag>/`. No GitHub API calls, so a private repo does not
   block installs. Checksums stay required when the `.sha256` object is
   published.
6. **Skip updates in unpackaged and unsigned builds.** Packaged + mac
   code-signed, or Linux AppImage (`APPIMAGE`). Quiet "Restart to update" UX
   and Settings controls unchanged in shape from the first revision of this ADR.

## Consequences

- `@chaeyn/maru-desktop` depends on `electron-updater`; notices stay regenerated
  in the same PR.
- Public downloads and in-app updates no longer need a GitHub token.
- First public install/update after a tag needs the R2 publish step to succeed;
  missing R2 secrets fail that step closed.
- GitHub Release assets remain available inside the private repo but are not the
  installer or updater feed.
- Development builds consume macOS runner minutes; the single concurrency group
  and paths filter keep that to one build per newest app-relevant main commit.
- Users on Stable never see `desktop/dev` objects; switching back from
  Development does not force a downgrade.
