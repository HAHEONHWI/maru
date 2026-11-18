# 0009. Composer controls: permission, model, and reasoning effort

- Status: accepted (with first implementation)
- Milestone: P (public alpha) / desktop
- Issue: #75
- Related: PRODUCT.md §4 (security and approvals), spec 0001 (assistant panel), spec 0003 (approvals), spec 0008 (connection settings)

## Goal

Let a user see and change, per chat, which model answers, how hard it thinks, and what it may do on the Gateway host. Let them pick what a new chat starts with.

## Problem

The composer had no permission setting, no model picker, and no effort picker. A user had to edit the OpenClaw config or type slash commands to change any of them, and could not see the current values at all.

## User stories

- In the composer's bottom row I see this chat's permission on the left and its model and effort on the right, and I change each one from a menu.
- When I pick Full access, Maru warns me and asks first.
- When this device or Gateway cannot change a control, the control says exactly why, such as the missing scope.
- In Settings → General I choose what new chats start with.

## Scope

| In | Out |
| --- | --- |
| Per-chat model, thinking level, and permission mode through `sessions.patch` | Changing an agent's configured defaults on the Gateway (`config.patch`, admin) |
| A new chat's first send creates it with its overrides through `sessions.create` | Fast mode, context window, verbose, and tool overrides |
| Defaults for new chats, stored on this computer | Syncing those defaults between devices |
| Disabled controls with the reason when a scope or method is missing | Asking the Gateway for more scopes from inside Maru |
| Confirmation before Full access | Controls in the subagent composer in the rail |

## Design

### Gateway fields

All three live on the OpenClaw session and persist there, verified against Gateway 2026.11.3.

| Control | Read from | Write with | Scope |
| --- | --- | --- | --- |
| Model | `sessions.describe` row `model`, `modelProvider`, `modelOverrideSource`; choices from `models.list({ agentId })` | `sessions.patch { model: "provider/id" }`, `null` clears | `operator.write` |
| Reasoning effort | row `thinkingLevel`, `thinkingLevels`, `thinkingDefault`; each model's `thinkingLevels` | `sessions.patch { thinkingLevel }`, `null` clears | `operator.write` |
| Permission | row `permissionMode`; agent `defaultPermissionMode` from `agents.list` | `sessions.patch { permissionMode }`, `null` clears | `operator.write`, and `operator.admin` for `full` |

A model counts as overridden only when `modelOverrideSource` is `user`. The effort menu lists the levels the Gateway reports for the selected model, and falls back to off, low, medium, high, and max when it reports none.

The Gateway retired the session fields `execSecurity` and `execAsk`. `permissionMode` replaces them, so Maru never sends the old fields.

### Permission labels

| Mode | Label | What it allows |
| --- | --- | --- |
| none | Default (agent's mode) | Follows the agent's setting. The label names the agent's mode when the Gateway reports it. |
| `read-only` | Read only | Reads in the workspace. No file changes, no commands. |
| `guarded` | Ask first | Reads and writes in the workspace. A human approves commands outside the allowlist. |
| `workspace` | Auto review | Reads and writes in the workspace. A reviewer model approves commands and asks a human when unsure. |
| `full` | Full access | Any file, any command, no approvals. |

### Availability

The bridge reports the granted scopes and the advertised methods on connect. `controlAccess` in `src/shared/session-settings.ts` turns them into one availability per control:

- Not connected: "Connect to the Gateway to change this."
- No `sessions.patch` method: every control is off, with that method named.
- No `models.list` method: only the model picker is off.
- No `operator.write` (or `operator.admin`): every control is off, with the scopes this device has.
- No `operator.admin`: Full access is off in the menu and in Settings, with the same kind of reason.

Maru also requests `operator.admin` (memory files and cron controls need it). The controls follow the scopes the Gateway actually granted, so a device approved with fewer scopes shows Full access as unavailable until the owner approves it again with `operator.admin`.

### Data flow

- `assistant.controls({ agentId, sessionKey })` returns the models, the chat's overrides, and the agent's defaults. A null session key reads a new chat.
- `assistant.patchSession(key, patch)` patches, then reads the session again and returns what the Gateway saved. On failure the menu shows the old value again and the composer shows the error.
- A new chat keeps its choices in the renderer. Its first send passes `newSession`, and the main process calls `sessions.create { key, agentId, ...overrides }` before `chat.send`.
- Settings → General shows each new-chat default as the composer's menu (same items and details), one row each, and stores them in `localStorage` (`maru.chatDefaults`). A new chat drops any default the connection or model list cannot apply.

### When the model list does not load

Gateway 2026.11.3 answers `models.list` (`operator.read`) with `models` plus catalog facts: `pendingProviders`, `refreshFailed`, and `providerOutcomes`. Before, Maru dropped any `models.list` failure and Settings → General stayed on "Loading models…" forever when the read failed. Now:

- `assistant.controls` returns `modelsError` (the formatted Gateway error, such as a missing scope or a timeout) instead of a silent empty list. An answer without a `models` array is an error too.
- `modelsNotice` says when a list that loaded may be incomplete: providers still loading, a failed catalog refresh, providers whose credentials were rejected, or no models at all.
- The model menu in the composer and in Settings → General opens even when the list failed, and shows the error or notice under its choices with **Retry**. Retry passes `refresh: true`, so the Gateway rebuilds its catalog instead of answering from cache. `models.list` gets a 90 s timeout because a refresh can probe every provider.
- Opening the composer's model menu reads the list again in the background, so a model account added in Settings shows without switching chats.
- Settings → Account → Model accounts reloads when the connection changes and shows a failed read with **Retry** instead of staying on "Loading…".

## Security and approvals

- Full access requires a confirmation that says the agent can change any file and run any command without asking, that pending approvals are canceled, and that switching back does not undo its work.
- The Gateway enforces scopes. Maru only mirrors the rule so the reason shows before the request fails.
- The main process validates every patch from the renderer. It accepts only the three fields and the four permission modes.

## Test plan

- Unit: the patch and send-input validators, `controlAccess`, the service against a mocked Gateway (read, patch, create-then-send, a rejected full-access patch, a failed `models.list` and its error text, a Retry that sends `refresh: true`), the `models.list` parser (2026.11 shape, missing `models`, catalog notices), and the composer and Settings components.
- Live: on a `maru-test-*` session, patch model, thinking level, and `guarded`, read them back from `sessions.list` and `sessions.describe`, confirm `full` fails with "missing scope: operator.admin", then clear all three.
