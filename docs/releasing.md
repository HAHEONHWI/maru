# Releasing

The public line is `0.1.0`. Desktop and server share one version. The stable feed is
`https://releases.maru.chaeyn.com/desktop/0/latest/`. This page is the order the
maintainer follows. It does not delete tags, create a release, or upload artifacts
by itself.

`.release-please-manifest.json` is already `0.1.0`. `bootstrap-sha` in
`release-please-config.json` is `d036cf0ec151fb2bc26ade2770cf7dd12b344ae1`, the
commit this line starts after. release-please ignores history through that commit.
Do not run the `release-please` workflow until `v0.1.0` is the only GitHub release.
A `chore` commit does not bump the version. The next release-please PR is the first
automated one, and it starts from the `v0.1.0` tag.

## v0.1.0 release day

Do these in order, in one sitting. `install.sh --server` with `MARU_VERSION=latest`
follows `releases/latest`. While no release exists, that install has nothing to download.

1. Merge the pull request that adds this document to `main`.
2. Delete the old GitHub releases and tags. Releases: `v0.6.0`, `v0.4.0`, `v0.3.0`.
   Tags: `v0.2.0`, `v0.2.1`, `v0.3.0`, `v0.4.0`, `v0.6.0`. Deleting a release with
   `--cleanup-tag` removes its tag. Delete any tag that is still there.
   If a release or a tag is already gone, continue with the next one.

   ```sh
   gh release delete v0.6.0 --repo chaeyn/maru --yes --cleanup-tag
   gh release delete v0.4.0 --repo chaeyn/maru --yes --cleanup-tag
   gh release delete v0.3.0 --repo chaeyn/maru --yes --cleanup-tag
   git push origin :refs/tags/v0.2.0
   git push origin :refs/tags/v0.2.1
   git push origin :refs/tags/v0.3.0
   git push origin :refs/tags/v0.4.0
   git push origin :refs/tags/v0.6.0
   ```

3. Tag `v0.1.0` on the merge commit from step 1, not on an older commit. Publish the
   GitHub release with the `## [0.1.0]` section of `CHANGELOG.md` as the body. Do not
   attach disk images by hand. Do not ask release-please to create this tag.

   ```sh
   git fetch origin main
   git tag v0.1.0 origin/main
   git push origin v0.1.0
   gh release create v0.1.0 --repo chaeyn/maru --title v0.1.0 --notes-file CHANGELOG.md
   ```

   Trim the notes to the 0.1.0 section before you publish if the file has later
   versions. Set the heading date to the release day if you want one.

4. Build signed and notarized. Publishing the release starts `desktop-build`.
   That job requires `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY_P8`,
   `APPLE_API_KEY_ID`, and `APPLE_API_ISSUER`. If any secret is missing, the job
   fails. It does not fall back to an unsigned app. Re-run `desktop-build` on the
   tag after the secrets are fixed. The verify step checks the signature, Gatekeeper
   assessment, and the stapled ticket.

5. Publish. The same green `desktop-build` job writes `support.json` (`latest`,
   `minSupported`, `notes`) next to `latest-mac.yml` and uploads to
   `desktop/v0.1.0/` and `desktop/0/latest/`. The upload includes the stable
   installer `Maru-mac-arm64.dmg` and its `.sha256`, and every file `latest-mac.yml`
   names (the zip and the versioned DMG). Confirm those objects answer HTTP 200.
   `release-floor.json` ships `minSupported` `0.1.0` unless the release body contains
   a line `minSupported: X.Y.Z`. Server install does not upload a server archive.
   `install.sh --server` builds the `v0.1.0` source, and `maru --version` prints
   `0.1.0`.

6. Smoke test, after the publish. Do not announce the release until these pass.
   - Clean macOS user: install the DMG from `desktop/0/latest/`. Gatekeeper opens it
     with no warning.
   - Clean Linux machine: `install.sh --server`, pair the desktop, send a message,
     open a terminal.
   - Update path: on a Mac with the signing secrets, package `0.1.0` and then `0.1.1`
     with `npm run dist:mac -w @chaeyn/maru-desktop` and `-c.publish.url` pointed at
     a scratch feed you control. Do not use `desktop/0/latest`, `desktop/0/beta`, or
     `desktop/0/nightly`. Install `0.1.0` from the scratch feed. With `minSupported`
     still `0.1.0`, the optional update button appears for `0.1.1`. Raise
     `minSupported` above the installed version and the forced screen appears.

## Beta and Nightly already on 0.7.0-beta

Accepted: desktops already on `0.7.0-beta.x` reinstall by hand. They were published
on the old `desktop/beta` prefix. New beta builds publish under `desktop/0/beta`,
and `scripts/desktop-channel-version.mjs` numbers them from the `0.1.0` manifest
(`0.2.0-beta.N`). That is older than `0.7.0-beta.x`, and the updater does not
install an older version. Quit Maru, download the disk image from `desktop/0/latest/`
or `desktop/0/beta/`, and replace `Maru.app`. The app id stays `com.chaeyn.maru`,
so user data, device pairing, and saved secrets stay.

The beta updater file `beta-mac.yml` names both the zip and
`Maru-<version>-arm64.dmg`. `scripts/publish-desktop-r2.sh` uploads every file that
yml names. A named file that was not built fails the job.

## Every later release

1. Merge the release-please pull request. That tags `vX.Y.Z`, updates `CHANGELOG.md`,
   and keeps the desktop, server, and memory-import versions on the same number.
2. Check `desktop-build`. It must be green, signed, and notarized. A missing Apple
   secret fails the job.
3. Set `minSupported` when an older install must update before it can be used.
   Change `release-floor.json` on `main` before the build, or put one line
   `minSupported: X.Y.Z` in that release's body. The body line applies to that
   publish only.
4. Smoke test the same three checks as v0.1.0, with the version you just built.
   Use a scratch feed for the optional button and the forced screen.
5. Publish is the R2 upload from the green `desktop-build` job. Confirm
   `desktop/0/latest/support.json` and every file named by `latest-mac.yml`.

Installed apps and servers read the feed every 30 minutes. The update button in the
app updates the paired server first, then the app (spec
[0048](specs/0048-joint-update.md)). A server installed with `install.sh --server` and
running as a user service updates itself from the release tag (or, for a Beta app, from
the server source that the Beta build publishes next to it, `desktop/0/beta/maru-server-<version>.tar.gz`)
and keeps the replaced build until the new one answers on `/healthz`. A server installed another way must be
updated by hand, and the app shows a banner until both sides match.

Beta and Nightly stay manual: `desktop-beta-build` and `desktop-dev-build`. They
do not write the stable feed. `desktop-beta-build` also packs the server source of
the built commit (`scripts/pack-server-source.sh`) and publishes it before the Beta
`support.json` that names it with its SHA-256. After a Beta publish, confirm that
`desktop/0/beta/support.json` has `serverArchive` and that the archive downloads. A dispatch without Apple secrets still packages an
unsigned build for those two workflows. Unsigned builds do not update themselves.
