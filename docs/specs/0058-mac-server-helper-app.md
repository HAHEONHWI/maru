# 0058. Maru Server runs as a helper app on macOS

- Status: accepted (with the implementation PRs)
- Date: 2026-12-04
- Issue: #1385, #1406
- Related: spec [0027](0027-maru-server.md) (the daemon and `maru service install`), spec [0057](0057-mac-computer-use-connector.md).

## Goal

On a Mac, every macOS permission prompt from the daemon names Maru and shows the Maru icon, System Settings lists Maru under the grant, and upgrading Homebrew node leaves the grant alone.

The ad hoc build below does not meet the last part: macOS ties an ad hoc grant to the code hash, and the helper's executable is a copy of node. #1406 ships a Developer ID helper with the desktop app so the grant follows the signing identity instead.

## Problem

The LaunchAgent ran `<node> cli.js serve`. macOS attributes a permission request to the executable, here a bare node with no bundle id, name, or icon. A grant then covers every script run by that node, and a new Homebrew node is a new binary that macOS asks about again.

## Design

`maru service install` on macOS builds `~/Library/Application Support/Maru/Maru Server.app`:

| Part | Content |
| --- | --- |
| `Contents/MacOS/Maru Server` | A copy of the node that `maru` runs on, so a later Homebrew upgrade does not change it |
| `Contents/Info.plist` | `CFBundleIdentifier` `com.chaeyn.maru.server`, name `Maru Server`, `LSUIElement`, and usage strings for local network, Apple events, Desktop, Documents, Downloads, and external drives |
| `Contents/Resources/AppIcon.icns` | The Maru icon, made with `sips` (best effort; the app still works without it) |
| Signature | `codesign --force --sign - --identifier com.chaeyn.maru.server` (ad hoc). A failed `codesign` stops the install before the service changes |

The LaunchAgent runs that executable with `cli.js serve`, and adds `AssociatedBundleIdentifiers` = `com.chaeyn.maru` so Login Items shows Maru.

The app is rebuilt only when the source node changes (path, size, mtime, kept in `Contents/Resources/node.stamp`). A rebuild changes the code hash, so macOS asks again. Re-running `maru service install` with the same node does not.

### Shipped helper (Developer ID)

The desktop bundle carries `Maru.app/Contents/Resources/Maru Server.app`:

| Part | Content |
| --- | --- |
| Executable | The node pinned in `apps/desktop/build/server-helper-node.json` (version and SHA-256 per arch), downloaded from nodejs.org in `afterPack` and checked before use. It does not depend on the person's node or Homebrew |
| `Info.plist`, icon | The same `apps/server/assets/maru-server-Info.plist` and icon as the ad hoc build |
| Signature | Developer ID, hardened runtime, signed in the `dist:mac` flow (`sign-mac-with-hash.cjs`) and notarized with the app. Files inside the helper get `build/entitlements.server-helper.plist` (node's stock set plus `disable-library-validation`, because the server loads `node-pty` and other addons that are not signed with this team) |

The designated requirement is the Developer ID default for identifier `com.chaeyn.maru.server`. It names the team, not the code hash, so macOS keeps the grant across node bumps and app updates. CI runs `scripts/ci-mac-verify-helper.sh` after `dist:mac`: strict verify, the requirement, the same team as the app, the entitlement, and that the helper's node is the pinned version.

`maru service install` looks for the shipped helper in `/Applications/Maru.app` and `~/Applications/Maru.app`. It uses one only if `codesign --verify --strict --deep --test-requirement=...` accepts it (identifier, Apple anchor, Developer ID certificate), so an unsigned or ad hoc local build is skipped. It copies the helper to the same `~/Library/Application Support/Maru/Maru Server.app` path, so the LaunchAgent does not change and a later move or update of `Maru.app` does not pull the running binary away. The copy is repeated only when the shipped executable's SHA-256 differs from the one stored in `Maru Server.shipped` beside it. With no valid shipped helper (a server-only install), the ad hoc build above is the fallback.

Switching from an ad hoc helper to the shipped one is a new identity, so the summary says macOS may ask once more. After that, node upgrades and Maru updates keep the grants.

### Upgrade

An existing LaunchAgent that runs a bare node is replaced by the helper one. The install summary then says macOS may ask for each permission once more, under the Maru name.

## Scope

| In | Out |
| --- | --- |
| The helper app, plist keys, and upgrade notice | Linux (unchanged) |
| The shipped, pinned, Developer ID helper and its choice over the ad hoc build | An Intel (x64) desktop build: the pin exists, but `dist:mac` builds arm64 only |
| | Child tools that ask on their own (cua-driver, iph) keep their own identity |

## Test plan

Unit tests in `apps/server/src/service/install.test.ts` cover the bundle contents, the plist, the call order, the upgrade notice, the no-rebuild path, a failed `codesign`, and the choice of the shipped helper over the ad hoc build (valid, missing, failed verification, ad hoc to shipped, changed shipped executable). `apps/desktop/src/main/server-helper.test.ts` covers the pin, the checksum refusal, the bundle layout, and the per-file entitlements. A real Mac is needed to check the prompts themselves:

1. On a Mac with Homebrew node, run `maru service install`, then trigger a Local Network, Documents, and Automation prompt from a bot. Each names Maru with the Maru icon.
2. System Settings → Privacy & Security lists Maru Server, not node.
3. `brew upgrade node`, restart the service. The grants hold and no prompt appears.
4. Login Items & Extensions shows Maru for the background item.
5. On a Mac with the notarized desktop app installed: `maru service install` reports `Developer ID, from Maru.app`. Grant Local Network and Documents once, `brew upgrade node`, update Maru, restart the service. No new prompt.
6. `codesign -dr - "/Applications/Maru.app/Contents/Resources/Maru Server.app"` shows `identifier "com.chaeyn.maru.server" and anchor apple generic ... certificate leaf[subject.OU] = <team>`.
7. A bot that runs a PTY terminal still works under the helper (`node-pty` loads under the hardened runtime).
