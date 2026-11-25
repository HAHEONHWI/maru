# 0011. Desktop auto-update via electron-updater (R2 feed)

- Status: accepted
- Date: 2026-11-16
- Updated: 2026-11-18 (Nightly + Beta channels; #247; Nightly base after a Beta); 2026-11-24 (Linux AppImage is no longer built or updated. Eligibility is the signed macOS app. `latest-linux.yml` is not part of the feed.); 2026-11-25 (Shared 0.1.0 line. Feeds move to `desktop/0/`. Old prefixes stay frozen. #842.)
- Issue: #147, #169, #247, #842
- Related: ADR [0003](0003-desktop-toolchain.md), spec [0007](../specs/0007-one-line-installer.md),
  spec [0014](../specs/0014-desktop-auto-update.md), spec [0045](../specs/0045-shared-release.md), PRODUCT.md §13.1

## Context

M2 expects Maru to be usable as a daily desktop app. When this was decided the
repository was private, and installs and updates had to work without access to it. Serving binaries through the
GitHub Releases API would need a runtime `GH_TOKEN` on every machine (or making
the repo public). The project already has a public Cloudflare R2 bucket
`maru-releases` at `https://releases.maru.chaeyn.com`.

Targets that must update: macOS arm64 (zip required for Squirrel.Mac; DMG stays
for first install) and Linux x64 AppImage. The updater needs `latest-mac.yml` /
`latest-linux.yml` and blockmaps next to those binaries.

People testing main day to day also need builds sooner than a full release.
That must stay opt-in so Stable installs never receive unfinished work. Open
source practice (Electron) uses Stable / Beta / Nightly with channel-specific
prerelease tags.

## Options

| Option | License | Fit | Cost |
| --- | --- | --- | --- |
| **electron-updater + generic provider on R2** | MIT | Maintained with electron-builder; AppImage + mac zip; no GitHub auth | One production dependency; CI must sync artifacts to R2 |
| electron-updater + GitHub provider | MIT | Same updater | Needs `GH_TOKEN` on each install while the repo is private, or a public repo |
| Electron `autoUpdater` only | — | Built-in | No Linux AppImage |
| Keep `install.sh` only | — | Already shipped | Owner stays on an old build until they re-run the installer |

## Decision

1. **Depend on `electron-updater` with the generic provider.** Default feed URL:
   `https://releases.maru.chaeyn.com/desktop/0/latest`. No GitHub provider and no
   `GH_TOKEN` / `GITHUB_TOKEN` in the app, `app-update.yml`, or the repository.
2. **Publish config in `electron-builder.yml`:** `provider: generic` with that
   URL. Packaging writes `app-update.yml` and emits `latest-*.yml` + `.blockmap`
   under `apps/desktop/release/`. Dist scripts keep `--publish never`.
3. **Release CI uploads to R2 and still attaches GitHub Release assets.** On a
   release tag, `desktop-build` uploads mac zip/dmg (+ stable names + `.sha256`),
   Linux AppImage (+ stable names + `.sha256`), blockmaps, and `latest-*.yml` to
   `s3://maru-releases/desktop/<tag>/` and overwrites `desktop/0/latest/` via the
   S3 API (`https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`). Credentials are
   GitHub Actions secrets `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY` only (env, never committed). GitHub Release upload
   remains for humans browsing the private repo.
4. **Opt-in Nightly and Beta channels (issues #169, #247).**
   - Nightly: workflow file `desktop-dev-build` (manual dispatch), versions
     `<base>-nightly.<n>` (n restarts at 1 per base; see spec 0014),
     publishes under
     `desktop/0/nightly/`. It does not write `desktop/dev/`. Never writes
     `desktop/0/latest/`.
   - Beta: workflow `desktop-beta-build` (manual dispatch on main or a release
     branch), versions `<base>-beta.<n>`, publishes only under
     `desktop/0/beta/`.
   - `<base>` is the next minor of the package, raised to the next patch of
     any base already on a more stable feed (Nightly: Beta + Stable; Beta:
     Stable). After `0.2.0-beta.1`, Nightly is `0.2.1-nightly.N`, so a Nightly
     never sorts below a shipped Beta or Stable.
   - Nightly builds macOS only by default; Linux is an opt-in dispatch input.
   - Settings → Updates offers Stable / Beta / Nightly. `allowDowngrade` stays
     false so prerelease → Stable waits for the next tagged release; Beta and
     Nightly set `allowPrerelease`. SemVer at the same base:
     `X.Y.Z-beta.N` < `X.Y.Z-nightly.M` < `X.Y.Z`.
   - release-please continues to produce only Stable `X.Y.Z`.
5. **`install.sh` reads the same public host.** Default channel
   `desktop/0/latest/`; `MARU_CHANNEL=beta|nightly` select `desktop/0/beta/` and
   `desktop/0/nightly/`; legacy `dev` still selects the frozen `desktop/dev/`;
   `MARU_VERSION` selects `desktop/<tag>/`.
   No GitHub API calls, so a private repo does not block installs. Checksums
   stay required when the `.sha256` object is published.
6. **Skip updates in unpackaged and unsigned builds.** Packaged + mac
   code-signed, or Linux AppImage (`APPIMAGE`). Quiet "Restart to update" UX
   and Settings controls unchanged in shape from the first revision of this ADR.
7. **One version for desktop and server, restarted at 0.1.0 (#842).** Both
   packages report that version. Each publish writes `support.json` beside
   `latest-mac.yml` (`latest`, `minSupported`, `notes`). A build below
   `minSupported` blocks until it updates. A build between the floor and
   `latest` offers an optional update. A failed read of that file does not
   block. `appId` and `productName` stay `com.chaeyn.maru` and `Maru`. Old feed
   prefixes are no longer written. Deleting old tags and resetting the
   changelog stay with #844.

## Consequences

- `@chaeyn/maru-desktop` depends on `electron-updater`; notices stay regenerated
  in the same PR.
- Public downloads and in-app updates no longer need a GitHub token.
- First public install/update after a tag needs the R2 publish step to succeed;
  missing R2 secrets fail that step closed.
- GitHub Release assets remain available inside the private repo but are not the
  installer or updater feed.
- Nightly and Beta builds consume macOS runner minutes; concurrency groups and
  manual dispatch keep that bounded. Self-hosted labels stay `maru-mac` /
  `maru-ci`.
- Users on Stable never see `desktop/0/beta` or `desktop/0/nightly` objects;
  switching back from Beta or Nightly does not force a downgrade.
