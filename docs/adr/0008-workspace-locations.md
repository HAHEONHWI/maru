# 0008. Workspace locations: this Mac and remote hosts at once

- Status: accepted
- Date: 2026-11-16
- Issue: #102
- Supersedes: decisions 1 and 5 of [ADR 0007](0007-remote-runs-over-ssh.md)

## Context

ADR 0007 gave Desktop one runs source: this computer or one ssh host. A user works on the computer that runs Maru as well as on a remote server, and wants both in the same list. They also want to open a terminal and start an agent run on either machine from Maru, not only watch runs an agent started.

## Decision

1. **Location.** Every run and terminal has a location: `local` (this computer, labelled "This Mac" on macOS) or `ssh:<host>`. This computer is always a location. Up to eight remote hosts can be added. Each location has its own source (ADR 0007's interface plus a shell runner), and all sources run at once. The runs list merges them newest first and keeps one problem line per location, so a dead ssh host does not hide local runs.
2. **Session key.** The renderer addresses runs and terminals by `run/<location>/<id>` or `term/<location>/<id>`. The main process parses it at the IPC boundary and routes to that location's source. Two machines can hold runs with the same name without colliding.
3. **Terminals.** A terminal is a window of the location's `maru-term` tmux session, attached like a run (ADR 0005) but in control from the start, since it is the user's own shell. It survives an app restart. Where tmux is missing, Maru starts a plain login shell in a pty (locally) or over `ssh -tt` (remotely). That shell lives until it is closed or Maru quits, and the UI says so.
4. **Launching runs.** New run writes the spec 0005 run directory (`started_at`, `meta.txt`, `prompt.txt`, `tmux_target`, `run.sh`) and starts the agent CLI in its own window of the location's runs session, with one POSIX `sh` script fed on stdin. It is the same script for this computer and for ssh. The window waits on a tmux `wait-for` channel until `pipe-pane` is in place, so `tty.log` has every byte. `run.sh` passes the prompt after `--` (so a leading `-` is not a CLI option) and writes `exit_code` and `ended_at` when the agent exits. If launch times out or fails after the window exists, Desktop abandons the `wait-for` channel and kills that window. Claude Code runs `claude`, Cursor runs `cursor-agent`. A probe script reports which of tmux and the CLIs a location has, and the dialog disables what is missing.
5. **PATH.** A Mac app started from the Dock gets launchd's PATH, without Homebrew. Local tmux, ptys, and scripts use the PATH from the user's login shell, read once at startup. Scripts also append `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin`, because an ssh command gets the remote's non-login PATH.
6. **Settings.** `<userData>/workspaces.json` holds `{ local, remotes[], defaultLocation }`. Until it exists, Maru reads the ADR 0007 file `runs-settings.json`: an ssh source becomes a remote host that stays the default. `MARU_RUNS_HOST` now adds a remote host next to this computer. Recent folders live in `workspaces-recent.json`, so remembering a folder never freezes the environment defaults into a settings file.
7. **Node status.** Settings shows whether this computer is paired to the Gateway as an OpenClaw node. It reads `node.list` (scope `operator.read`) over the assistant connection and matches the node's display name to this computer's hostname, because the OpenClaw node on a Mac is a different device from Maru's operator device. It is read-only.

## Consequences

- Each refresh costs one local scan plus one ssh round trip per remote host for runs and one more for terminals. Both use the shared `ControlMaster` connection.
- Launching a run is running commands as the user. It goes through the trusted-frame check of ADR 0003, and the runs audit log records `launch`, `open-terminal`, and `close-terminal` with metadata only. The prompt is never logged.
- The hostname match for node status can miss a node the user renamed. The row then says "not paired" and links to the pairing docs, which is the safe direction.
- A plain shell has no tmux history, so wheel scrolling does nothing there.
