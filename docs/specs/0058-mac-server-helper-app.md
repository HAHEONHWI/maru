# 0058. Maru Server runs as a helper app on macOS

- Status: accepted (with the implementation PR)
- Date: 2026-12-04
- Issue: #1385
- Related: spec [0027](0027-maru-server.md) (the daemon and `maru service install`), spec [0057](0057-mac-computer-use-connector.md).

## Goal

On a Mac, every macOS permission prompt from the daemon names Maru and shows the Maru icon, System Settings lists Maru under the grant, and upgrading Homebrew node leaves the grant alone.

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

### Upgrade

An existing LaunchAgent that runs a bare node is replaced by the helper one. The install summary then says macOS may ask for each permission once more, under the Maru name.

## Scope

| In | Out |
| --- | --- |
| The helper app, plist keys, and upgrade notice | Developer ID signing and notarization of the helper (needs the desktop release pipeline; follow-up) |
| Linux is unchanged | A node pinned independently of the node that runs `maru` |
| | Child tools that ask on their own (cua-driver, iph) keep their own identity |

## Test plan

Unit tests in `apps/server/src/service/install.test.ts` cover the bundle contents, the plist, the call order, the upgrade notice, the no-rebuild path, and a failed `codesign`. A real Mac is needed to check the prompts themselves:

1. On a Mac with Homebrew node, run `maru service install`, then trigger a Local Network, Documents, and Automation prompt from a bot. Each names Maru with the Maru icon.
2. System Settings → Privacy & Security lists Maru Server, not node.
3. `brew upgrade node`, restart the service. The grants hold and no prompt appears.
4. Login Items & Extensions shows Maru for the background item.
