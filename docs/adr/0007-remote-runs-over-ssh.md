# 0007. Remote runs over ssh

- Status: accepted
- Date: 2026-11-15

## Context

The user runs Maru on a Mac, but Claude Code and Cursor runs live on a remote server: one tmux session, one window per run, and one folder per run under a runs folder (the ssh default is now session `maru-runs` and folder `~/.maru/runs`, the same as on this computer). Spec 0005 planned to reach a remote run through the remote terminal service behind Cloudflare Access (PRODUCT.md §5.1), which does not exist yet. The user already has key-based ssh to the server, and §5.1 already routes SSH over Tailscale.

## Decision

1. **Runs source.** Desktop reads runs from one source: this computer, or an ssh host. Every run file read, tmux command, and terminal attach goes through it, so the viewer, stop, and discovery never mix machines.
2. **Transport.** The system `ssh` client with `BatchMode=yes` (never prompts), `ConnectTimeout`, keepalives, and `ControlMaster=auto` with `ControlPersist`. The control socket lives in `<userData>/ssh/` (0700), named by a hash of the host so the path fits the macOS socket limit. No new port, daemon, or public path.
3. **Discovery.** One POSIX `sh` script per refresh, fed on stdin, prints the tmux windows and each run folder's metadata. File contents travel as base64. A finished run sends only its result's first line; an unfinished one sends its rendered screen (`capture-pane`) or a short `tty.log` tail.
4. **Live view.** The viewer session from ADR 0005, created with remote tmux commands, and a pty running `ssh -tt <host> tmux attach-session -f ignore-size,read-only`. Taking control re-attaches without `read-only`, because a tmux client's read-only flag cannot be cleared on its own (`switch-client -r` also toggles `ignore-size`). The main process also drops input while watching.
5. **Settings.** Non-secret values (kind, host, session, root) in `<userData>/runs-settings.json`, with `MARU_RUNS_*` environment variables as defaults. Host, session, and root are validated before they reach ssh or a shell: no leading `-`, a narrow character set, and an absolute or `~/` root.

## Consequences

- Maru needs key-based ssh that works without a prompt. Unknown host keys, refused keys, and unreachable hosts show in the runs list as a message instead of a hang.
- A refresh on a real runs folder of about 30 runs is under 40 KB and one round trip over the shared connection.
- Remote windows keep a shell after the agent exits, so stop over ssh sends Ctrl-C and marks `.stopped` but does not close the window.
- The Access-fronted remote terminal service stays the plan for Web and iOS (M5, M6). Desktop can move to it later by adding a source.
