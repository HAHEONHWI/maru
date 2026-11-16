# 0008. Cleanup safety rules

- Status: accepted
- Date: 2026-11-16

## Context

Agent runs leave git worktrees, run directories, `node_modules` / build caches, and finished tmux windows on disk. Maru needs a built-in cleanup so the machine stays lean, but a wrong delete can wipe uncommitted work or a live run.

## Decision

1. **Dry-run first.** Scan always returns a listing with paths, kinds, sizes, and a refuse reason when an item is unsafe. Apply deletes only after an explicit confirm (UI) or `--apply` (CLI).
2. **Never delete protected work.** Refuse a git worktree when `git status --porcelain` is non-empty, when it has no upstream, or when it has commits not on the upstream (`@{u}..HEAD`). Refuse a run directory while its state is `running` (live tmux window or no finished marker).
3. **Age and size gates.** Finished run dirs and cache folders become candidates only after the configured age (default 14 days). Optional auto-clean also requires the total reclaimable size to meet a threshold before it runs without a fresh confirm.
4. **Same rules everywhere.** Settings → Cleanup, scheduled auto-clean, and `npm run cleanup` share one scanner and one safety checker. Auto-clean never overrides a refuse reason.
5. **Metadata only in logs.** Audit records path, kind, bytes, and outcome — never file contents or prompts.

## Consequences

- Dirty or unpushed worktrees and running runs stay until the user finishes or pushes them.
- Callers that want a delete must pass confirm / `--apply`; a listing alone never removes anything.
- Tests lock the refuse cases (dirty worktree, unpushed commits, running run) so a future change cannot weaken them quietly.
