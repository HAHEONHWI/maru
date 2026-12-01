# 0022. Required tools setup (tmux)

- Status: accepted
- Milestone: M2 Desktop workspace
- Issue: #244
- Related: [0007](0007-one-line-installer.md), [0005](0005-background-runs.md), ADR [0008](../adr/0008-workspace-locations.md)

## Goal

After installing Maru, and again inside the desktop app, the user can see which host tools Runs and terminals need, install the missing ones with an explicit command, or copy that command. Detection and install recipes live in one shared catalog used by `scripts/install.sh` and the app.

## User stories

- I run the one-liner installer and, unless I pass `--no-deps`, a missing `tmux` is installed or I am told the exact command.
- On macOS, Maru uses Homebrew when it is present; when it is missing, the installer prints the Homebrew install one-liner and continues without installing Homebrew itself.
- On first launch (and later via Settings → Setup check) I see the tools Maru needs (tmux) for this computer and each configured runs location, with Install or Copy command for anything missing.
- When a run cannot start because `tmux` is missing, the UI links me to Setup check instead of a bare error.

## Scope

| In | Out |
|---|---|
| Shared catalog (id, why, level, detect, per-OS install) | Windows package installs |
| `install.sh` `--no-deps`, deps after app install, dry-run plan | Silent Homebrew bootstrap |
| Settings → Setup check + first-run open when required tools missing | Auto-sudo without a confirmation dialog in the app |
| Link from New run / New terminal missing-tmux copy to Setup check | Changing plain-pty terminal fallback |
| README / CONTRIBUTING notes | Gateway one-liner |

## Design

### Shared catalog

`apps/desktop/src/shared/required-tools.ts` is the source of truth:

| Tool | Level | Platforms | Detect |
|---|---|---|---|
| `tmux` | required | darwin, linux | `command -v tmux` |

Install recipes: Homebrew / apt / dnf / pacman / zypper for package tools; Agent CLIs (Claude Code, Codex, Copilot, Kiro, Auggie, Grok Build, Antigravity, Cursor) are not part of the catalog. Settings → Models shows, per device, whether each engine's CLI is installed and signed in (from `agent.list`) with its install command.

_Updated 2026-12-01 (issue 1232): Claude Code and Cursor CLI rows removed from Setup check._ `install.sh` embeds the same package commands; a unit test fails if they drift from the catalog.

### Installer

After a successful app install (and in `--dry-run` as a plan only):

1. Skip entirely when `--no-deps`.
2. Detect missing required tools for this OS.
3. macOS: if `brew` exists, `brew install …` for missing packages; if not, print the Homebrew install one-liner and skip package installs.
4. Linux: pick apt / dnf / pacman / zypper; with a TTY ask before `sudo`; without TTY or sudo, print the exact command.
5. Idempotent: already-present tools are skipped.

### App Setup check

- Settings section **Setup check**.
- Snapshot: for local + each remote location, list catalog tools that apply, present/missing, and the install command for that host’s OS/package manager.
- **Install** opens a confirm dialog that shows the exact command, then runs it through the location’s existing `exec` (local or ssh) with a longer timeout.
- **Copy command** uses the runs clipboard helper.
- First window: if any local required tool is missing and the user has not dismissed Setup check, open Settings on that section once.
- The New terminal missing-tmux note includes an “Open Setup check” control. (New run, which had the same link, was removed on 2026-11-23.)

### Maru Server from Get started

The Get started step "Choose where Maru lives" (spec [0038](0038-main-device.md), First run) runs the same installer as the Maru Server row of Setup check, `install.sh --server --service`, on this computer or on an ssh host, from its own dialog. Before it installs, one probe script reads the OS, Node (24 or newer), npm, tmux (3.2 or newer), free space in the home folder (1 GB), whether Maru Server is installed, the port in its `config.json`, and on Linux whether the user lingers. A server that is already installed is not installed again. The pairing code comes from `maru device pair` on that computer, so the person types nothing. Setup check keeps its own Install Maru Server row.

## Test plan

- Catalog unit tests (levels, platforms, command selection, detection parsing).
- `install.sh`: `sh -n`, shellcheck, `--dry-run` / `--no-deps` flag parsing; sync test vs catalog.
- Setup check renderer tests (list + link from launch dialogs).
- `npm run check`.
