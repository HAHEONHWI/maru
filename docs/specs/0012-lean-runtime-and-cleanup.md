# 0012. Lean runtime and agent byproduct cleanup

- Status: draft
- Milestone: operational quality after M1
- Related: spec [0005](0005-background-runs.md), ADR [0005](../adr/0005-terminal-engine-and-run-attach.md)·[0009](../adr/0009-cleanup-safety-rules.md)

## Goal

The Maru desktop app is, by default, as light as comparable agent runtimes. It lowers idle and active memory, and safely removes what agent runs leave behind: worktrees, run directories, caches, and dead tmux windows. A Claude Code / cursor-agent run that Maru already knows about opens for live viewing with no extra setup. (The live New run / New terminal UI is in the scope of PR #103)

## Resources

- Heavy views (Settings, Memory, the Runs terminal / Ghostty, Markdown) load when they are used.
- The local run list is refreshed by `fs.watch` on the runs root. Polling is only a backup (visibility, ssh).
- tmux holds the live terminal scrollback, and the renderer keeps it short. For an ended run, only the tail of `tty.log` is read from disk.
- A closed terminal drops its pty, viewer, and WASM at once. There is one watcher per source.

## Cleanup

- Candidates: `.claude/worktrees/*`, the worktree of an ended maru-run, run directories that ended more than N days ago, the `node_modules` and build caches inside them, and the dead tmux windows of ended runs.
- The default is a dry-run list (with sizes). Deletion needs a confirmation in the UI or `--apply` in the CLI.
- The safety rules are ADR 0009. Tests pin the refusal of dirty or unpushed worktrees and of running runs.
- The Settings → Cleanup panel and `npm run cleanup` use the same engine. The optional scheduled automatic cleanup applies age and size thresholds.

## Live visibility

- An attach by main starts as watching. A run opened from Activity / Runs shows its tty stream at once.
- New run / New terminal and multiple locations are PR #103. This spec covers only the buffers, watchers, and cleanup on the main path.
