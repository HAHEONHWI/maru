# 0020. Each extra Claude subscription signs in to its own Claude Code folder

- Status: accepted
- Date: 2026-11-30

## Context

A Claude subscription account on the agent wire ran Claude Code with the server's own environment, so every Claude account read the same Claude Code login (`~/.claude`, or `CLAUDE_CONFIG_DIR` when set). Adding a second Claude account only added a row: signing it in replaced the one shared login, and both rows used the same plan and the same usage limit. A person with two Claude plans could not keep both signed in, and could not fall back from one plan to the other when the first reached its usage limit.

Claude Code keeps its login, settings, and history in the folder that `CLAUDE_CONFIG_DIR` names.

## Decision

1. **The first Claude account keeps the shared login.** A Claude account added while no other Claude account uses the shared login runs Claude Code with the server's environment, as before. It still picks up a login that Claude Code already has on the primary, and existing accounts keep working with no migration.
2. **Every other Claude account gets its own folder.** When a Claude account is added while another one already uses the shared login, the server creates `$MARU_HOME/claude-accounts/<id>/` (mode 0700). Every Claude Code process for that account (login, sign-in check, model list, and chat sessions) runs with `CLAUDE_CONFIG_DIR` set to that folder. A folder's presence is the only state, so no column or migration is added.
3. **Removing the account signs it out and keeps the folder.** The server cancels an open sign-in, stops the account's Claude process, deletes the row, runs `claude auth logout` with the account's `CLAUDE_CONFIG_DIR` (which also clears a macOS Keychain entry), and deletes `.credentials.json` if it is still there. Settings and Claude Code history in the folder stay. Adding an account with the same id again reuses the folder, signed out.
4. **The server still never holds the Claude token.** The token stays in Claude Code's own store, now one per folder.

## Consequences

- Several Claude plans can be signed in at the same time and used in a bot's fallback chain, each with its own usage limit.
- An extra account starts signed out even when Claude Code on the primary is signed in, and needs its own sign-in.
- Folders of removed accounts stay under `$MARU_HOME/claude-accounts/` until the person deletes them.
- Removing the first account does not move the shared login to another account. A Claude account added afterwards uses the shared login again.
- Workers that run the `claude` CLI in a terminal still use the shared login. Choosing an account for a Worker is a separate change.
