# 0027 plan. Maru Server, phases 0 and 1

- Status: draft (task list for review)
- Issue: #323
- Related: spec [0027](0027-maru-server.md) (the design; section numbers below point there), spec [0028](0028-connectors.md) (connectors, phase 1d), ADR [0013](../adr/0013-replace-openclaw-with-maru-server.md)

## Goal

An ordered task list for phase 0 (skeleton and proofs) and phase 1 (chat for one bot on Maru's loop) of spec 0027 §5. Each task is one agent run of a few hours and one pull request. Phases 2 to 5 get their list when phase 1 ends.

## Rules for every task

- One task, one PR, one branch. The PR title follows the `commit-titles` skill.
- Run `npm run check` locally before pushing. CI runs `check` only on `main`, so the local run is the gate.
- Existing bots stay on the Gateway and must keep working. Nothing new is built on the Gateway, and no task changes `chatDisplay.ts`, `parse.ts`, or the notice settle window for Gateway bots.
- The server packages import nothing from Electron. `packages/protocol` must also load in a browser.
- Tests and fixtures use synthetic bots, hosts, keys, and transcripts only. A test against a real provider or a real agent CLI is opt-in by environment variable.
- A task that changes a contract in spec 0027 updates the spec in the same PR.
- **macOS** in the last column means the acceptance check needs the real macOS app. Everything else is checked on Linux with unit and integration tests. A macOS task still lands its code and tests first; the macOS check is listed in the PR as open until someone runs it.

## Phase 0. Skeleton and proofs

Exit (spec 0027 §5): a paired desktop shows "connected" to a Maru Server on another machine through the tunnel; resume after a dropped connection loses no events; the storage choice is confirmed; the ACP proof passes for both CLIs or names a fallback. Result (2026-11-19): Claude Code passed, Codex failed two checks, and ChatGPT plans use token sharing instead (spec 0027 §8 Q1b).

| ID | Title | Scope | Files / areas | Acceptance check | Depends on | macOS |
| --- | --- | --- | --- | --- | --- | --- |
| 0.1 | Protocol package | Frame shapes (request, response, event), error codes, the protocol version integer, and types plus validators for the methods and events phases 0 and 1 use (§2.4). The settings-parity test, empty for now: it fails when a settings method has no `maru` command | new `packages/protocol` | Unit tests for every validator (valid, invalid, unknown field); typecheck; the package builds for Node and for the renderer | — | |
| 0.2 | Storage choice and schema | Try `node:sqlite` on the pinned Node (WAL, transactions, full-text search) and decide between it and `better-sqlite3`. Migrations for the §3.2 tables phases 0 and 1 need, and the `events` log with a server-wide `seq` | new `apps/server/src/db/`; spec §2.11 | A migration test from an empty file; a test that writes events from two writers and reads "everything after `seq`" in order; the decision and its reason written into spec §2.11 | — | |
| 0.3 | Daemon and CLI skeleton | `maru serve`: data directory (§3.1), `config.json`, Unix socket (mode 0600), loopback HTTP and WebSocket on one port, `GET /healthz`, logs. `maru status` and a first `maru doctor`. Every other subcommand is a client of the socket | `apps/server/src/daemon/`, `src/cli/`, the `maru` bin | Integration test: start the daemon in a temporary `MARU_HOME`, `maru status` answers, the socket is 0600, a non-loopback bind is refused; cold start of the CLI and the daemon measured and printed | 0.1, 0.2 | |
| 0.4 | Pairing, `hello`, and resume | `POST /pair` with a one-time code (ten minutes), `maru device pair / ls / revoke`, the Ed25519 nonce check in `hello`, resume by `seq`, `reset` when too old, a ping every 25 seconds, and `bot.list / create` so there is something to sync | `apps/server/src/devices/`, `src/protocol/` | Integration test: pair, connect, create bots, cut the socket mid-stream, reconnect with the last `seq`, and receive every event once; an unknown key and a revoked device are refused; a second use of a pairing code fails | 0.3 | |
| 0.5 | Sealing key and service install | `secrets.enc` (AES-256-GCM), the sealing key from a systemd credential, the Keychain, or `maru unlock`, and the refusal when none exists (§2.2, §8 Q4). `maru service install` for a systemd user unit and a launchd agent | `apps/server/src/secrets/`, `src/service/` | Unit tests: seal, open, wrong key, no key source refuses and says why, nothing secret in logs. Linux: the unit starts the daemon with a credential. macOS: Keychain sealing and the launchd agent | 0.3 | macOS |
| 0.6 | Proof: three HTTP wire formats | One streamed turn with a tool call on `messages`, `responses`, and `chat-completions`, against each provider's own documentation. Collect the error shapes that `classify` needs (rate limit, overload, expired key, quota, context too long, refusal) | `apps/server/proofs/wire/`; recorded synthetic fixtures; spec §2.2 | The scripts run with real keys when the environment variable is set; fixtures with no real ids or keys are committed; a short findings list is added to spec §2.2 | — | |
| 0.7 | Proof: an agent CLI as a model over ACP | Claude Code and Codex over ACP: which adapter and version, the CLI's own tools off, Maru's tools from a stub MCP server, a fresh session carrying a replayed context, `session/cancel`, the sign-in status, where the model list comes from, and the time and request size of one turn. Record each vendor's current authentication and terms pages for §8 Q1a | `apps/server/proofs/agent/`; spec §2.2 and §8 | The script runs against signed-in CLIs when opted in and prints pass or fail per check per CLI; the spec records the result, and for a failed check the fallback (the CLI's own non-interactive mode) | — | |
| 0.8 | Desktop: connect to a Maru Server | A setting, off by default, to add a Maru Server by address and pairing code. It reuses the sealed device identity (ADR 0006) and the Cloudflare Access headers. The roster lists bots from both backends, and a bot belongs to exactly one | `D/main/connection/`, new `D/main/server/`, `D/shared/connection.ts`, Settings → Connection | Unit tests for the client (hello, resume, backoff, error codes); a fake-server test for the roster merge. macOS: pair with a server on another machine through the tunnel and see "connected"; sleep and wake resumes | 0.4 | macOS |

Tasks 0.1, 0.2, 0.6, and 0.7 have no dependency and can run at the same time.

## Phase 1. Chat for one bot on Maru's loop

Exit (spec 0027 §5): a new bot on Maru Server is used for three days of real work, reaching the owner's services through connectors (1d); a disabled first account mid-turn ends in a reply from the second model with a visible line; every account disabled ends in the error row, and Retry works after one is restored; a second device shows the same unread state; the §7 targets hold.

### 1a. The loop on API keys, with fallback

| ID | Title | Scope | Files / areas | Acceptance check | Depends on | macOS |
| --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Accounts and the `messages` and `responses` adapters | The `Provider` interface; `account.list / add / remove / test` and `maru account`; API keys in the sealed store; streaming and tool calls on the two formats; one `classify` per format | `apps/server/src/providers/`, `src/accounts/` | Unit tests on the fixtures from 0.6; a table test of `classify` from recorded errors; a key is never returned by a method or written to a log; the contract test passes when opted in | 0.5, 0.6 | |
| 1.2 | Model list | `model.list / refresh`, the per-account state (`fresh`, `refreshing`, `stale`, `failed`), the daily refresh, the `model` event, `maru model` | `apps/server/src/models/` | Tests: `model.list` answers from the store while the provider hangs; a failed fetch gives `failed` with the error and never a plain empty list; `refresh` recovers; the event fires once per change | 1.1 | |
| 1.3 | Turn engine | `conversation.send / read / stop`; the turn states and triggers; store before run; `message`, `message.delta`, and `turn` events; one reply per turn (§2.3); the step limit; a turn running at restart ends as `interrupted`; `conversation.read` returns the newest page or the page before a `seq`, and the `seq` it is current to | `apps/server/src/loop/`, `src/conversations/` | With a fake provider: a send returns a turn id before any model call; narration before a tool call is stored on the step, not as a message; a reply that lands during a read appears once on the client side of the test; a long conversation is read from the newest page backwards with no gap and no repeated row; kill and restart gives `interrupted` with Retry | 0.4, 1.1 (the interface) | |
| 1.4 | Tools and the permission function | `read`, `write`, `edit`, `search`, `shell`; `decide` for the five modes, the allowlist, and the always-ask list; redaction of every stored tool result; a tool call with no stored result is never run again | `apps/server/src/tools/`, `src/permissions/` | A table test of `decide` for every mode and tool kind; path checks for the bot folder and the working folder; a redaction test; a restart test that shows no second run of a tool call | 1.3 | |
| 1.5 | Approvals, audit, and the bot's `maru` commands | `approval.list / resolve`, expiry as deny, the audit table; the per-turn token; `maru send [--file] [--progress \| --quiet]`; the settings commands a bot may not call without approval (§2.6) | `apps/server/src/approvals/`, `src/cli/` | Tests: `ask` reaches two connected clients and one answer resolves it for both; an unanswered approval expires as deny; a token from one bot cannot post to another conversation; a settings command from a non-orchestrator bot is refused | 1.4 | |
| 1.6 | Fallback chain and failed turns | The chain on the bot (`bot.update`) and the head of chain per conversation (`conversation.settings`); the failure table of §2.2 (retry, backoff, skip-until, compaction hook left as a stub); attempts stored on the turn; the status text in `turn`; the error row; `conversation.retry` | `apps/server/src/loop/fallback.ts` | A fake provider that fails on command. A table test covers every failure class before the first byte, mid-text, and between tool steps, and asserts the end state, the row, the attempt list, and that no tool call ran twice | 1.3, 1.1 | |
| 1.7 | Desktop: chat with a Maru Server bot | A main-process service that maps protocol events to the renderer's existing store types, with none of the Gateway parsing: history (the newest page first, older pages when the user goes there), send, queue and interrupt, streaming, steps, stop. Rows keep the server's message ids, and the thread rules of the [desktop performance spec](0027-desktop-performance.md) hold. Optimistic create and delete of a bot with client-made ids (spec 0023) | new `D/main/server/assistant.ts`, `D/renderer/assistant/store.ts` (source switch only) | Unit tests against a fake server; the reply-once and history-merge tests pass with no de-duplication code on this path; `npm run bench:desktop` shows no regression in the long-thread and streaming numbers. macOS: a conversation with a server bot, streamed, with steps and Stop | 0.8, 1.3 | macOS |
| 1.8 | Desktop: controls, approvals, failed turns, accounts | The composer controls through `conversation.settings`; the permission menu with the Full access confirmation; approvals on the one connection; the failed-turn row with attempts, Retry, and Change model; Settings → Account for API-key accounts and Model fallbacks through `bot.update`; the model menu states with Retry | `D/renderer/assistant/` (controls, failed-turn row, Account settings), `D/main/server/` | Component tests for each state (list failed, stale, switching, exhausted chain). macOS: disable the first account mid-turn and see the reply from the second model with its line; disable all and use Retry after restoring one | 1.2, 1.5, 1.6, 1.7 | macOS |

### 1b. Subscription accounts

| ID | Title | Scope | Files / areas | Acceptance check | Depends on | macOS |
| --- | --- | --- | --- | --- | --- | --- |
| 1.9a | ChatGPT subscription account: token-sharing sign-in on the `responses` wire | OpenAI's Sign in with ChatGPT token sharing (§2.2, §8 Q1b): the sign-in runs on the computer with the browser and the credential is moved to the server, as OpenAI's Self-hosted VMs page describes. A sign-in module the `maru` CLI and the desktop app share: its own host id, the loopback listener, first-time registration as "Maru" and the issued client id, PKCE, `state`, `nonce`, the code exchange, ID-token and scope checks. `maru account signin`, which runs it and hands the credential to the server. Server: `account.add` for the `chatgpt` kind takes the credential, checks the ID token and the scope, and seals it; its own host id; refresh with rotation, one at a time per account; the plan-token profile of the `responses` adapter (fields this route rejects left out); the model list from `/v1/models` with a built-in fallback; the sharing error codes in `classify` | `apps/server/src/accounts/` (with the shared sign-in module), `src/providers/` (`responses`, `classify`), `packages/protocol`, `src/cli/` | Unit tests against a fake issuer and token endpoint: a first sign-in saves the issued client id, a sign-in without the sharing scope adds no account, a wrong `state`, `nonce`, or client id is refused, the client writes no token to disk, the server refuses a credential whose ID token or scope does not check, a rotated refresh token replaces the old one in one write, and a final refresh error flags the account. A table test maps every sharing code of §2.2 to its class, and a usage-limit or not-eligible error moves to the next chain entry with no retry. No token appears in a method result, an event, or a log. Opt-in test against a real plan: sign in on one machine, move the credential, and send a turn and a refresh from the server | 1.1, 1.6 | |
| 1.9b | Claude subscription account: the `agent` wire over ACP | The ACP client; the MCP server that offers Maru's tools to the CLI, with every call going through `decide` and stored as a step; one CLI process per account, started on first use and stopped when idle; cancel, watchdog, and `classify` for this wire; the engine description for Claude Code (detect, version, sign-in status, adapter, tools-off option); the contract test in `maru doctor`. Codex is not an engine of this wire (§2.2) | `apps/server/src/providers/agent/`, `src/engines/` | Unit tests with a fake ACP agent: tool calls are stored and permission-checked, a failure mid-turn continues on the next chain entry without running a stored tool call again, cancel stops the CLI. Opt-in test against the installed Claude Code | 0.7, 1.4, 1.6 | |
| 1.10 | Subscription accounts in Settings and the composer | Both subscription kinds. ChatGPT: Sign in runs the whole sign-in in the desktop app (browser, loopback listener, code exchange, with the module from 1.9a) and then moves the credential to the server with `account.add`, keeping no copy; the plan-sharing state, the usage link, and Sign out. Claude: sign-in state from Claude Code, and Sign in, which in phase 1 opens a terminal pane when the primary is this computer or an existing ssh location, and otherwise shows the command to run; the `/terminal` route of phase 2 removes that limit. The model list of each kind in the composer. Settings advises a second account behind a subscription entry | `apps/server/src/accounts/`, `D/main/server/`, `D/renderer/assistant/` (Account settings, model menu) | Server tests for the state changes of both kinds (signed out, signed in, sign-in expired mid-turn falls to the next entry and flags the account; for ChatGPT also plan sharing not granted and usage limit reached). macOS: sign in to ChatGPT from Settings and send a turn on the plan; sign in to Claude Code from Settings and send a turn on the subscription | 1.2, 1.8, 1.9a, 1.9b | macOS |

### 1c. The rest of chat

| ID | Title | Scope | Files / areas | Acceptance check | Depends on | macOS |
| --- | --- | --- | --- | --- | --- | --- |
| 1.11 | Bot folder, instructions, memory files, skills | `bot.files.list / read / write / delete` inside the bot folder; the instructions composed per turn with spec 0020's budget and a visible note when something was cut; skills listed in the context and read on use; the shipped skills moved to `skills/` plus the new `maru` skill; the Memory editor wired for server bots | `apps/server/src/bots/`, `src/skills/`, `skills/maru/`, `D/main/server/memory.ts` | Tests: path escapes are refused; the budget cuts in the specified order and reports it; a skill body is read only when used. macOS: edit a fact in Settings → Memory and see the bot use it | 1.3 | macOS |
| 1.12 | Compaction and `history` | The rolling summary near the window limit, kept model-neutral; "context too long" compacts once and retries (completes the stub in 1.6); the `history` tool over full-text search; every message stays in the database and in `conversation.read` | `apps/server/src/loop/compact.ts`, `src/tools/history.ts` | Tests with a small fake window: the summary is written once, recent messages stay word for word, a fallback model continues with the same summary, and `history` finds a message older than the summary | 1.6 | |
| 1.13 | Media | `PUT /media` (streamed, size limit) and `GET /media/<id>` with the device signature or a short-lived signed query; the content-hash store; attachments on `conversation.send`; image input to a model that accepts images; `maru send --file`; the desktop upload and its cache pointed at the one route | `apps/server/src/media/`, `D/main/local-files/` | Tests: the same bytes are stored once; an unsigned request is refused; a file a bot sends arrives as one message with name, type, and size. macOS: send an image and receive one, with thumbnail, lightbox, Copy image, and Save | 1.5, 1.7 | macOS |
| 1.14 | Unread, notices, reactions, edit and resend | `conversation.markRead`, the one unread count per conversation (`assistant` and `card` rows, so a routine card of phase 3 counts in `main` with no second count) and the `read` event (§2.3); the `notice` payload (§2.4); `message.react` and `maru react`, with the user's reaction given to the bot at its next turn; `conversation.edit`. Desktop: badges, the NEW divider, the Dock badge, and notifications for server bots read these values with no settle window | `apps/server/src/conversations/`, `D/main/server/`, `D/main/notifications/`, `D/main/dock-badge.ts` | Tests with two clients: both show the same count and divider; one notice per turn, none for a progress row; an edit marks later messages as replaced and runs again. macOS: a notification from an unfocused app opens the chat at the NEW divider, and the Dock badge matches | 1.7 | macOS |
| 1.15 | Account defaults, bot appearance, settings parity | `settings.get / update` and `maru settings`; appearance on the bot row through `bot.update`; `maru bot set`; the settings-parity test now covers every method of phases 0 and 1. Desktop: Settings → General and Edit agent save to the server for server bots | `apps/server/src/settings/`, `packages/protocol`, `D/renderer/assistant/` (General settings, Edit agent) | The parity test passes and fails when a command is removed; a default set on one client shows on a second; Full access without the confirmation field is refused | 1.5, 1.8 | |
| 1.16 | Phase 1 exit checks | A scripted run with a fake model for the §7 targets (CLI start, daemon ready, idle memory, time from send to the model request, bytes stored per short turn); a server-bot path in `npm run bench:desktop`, where a fake Maru Server drives the desktop main-process path (protocol events, then the store, then IPC) so a server bot is measured like a Gateway bot; the fallback drill and the two-device unread check as integration tests; a checklist for the three days of use, with what to record | `apps/server/bench/`, `apps/server/test/`, `scripts/bench-desktop.mjs` | The script prints each target with pass or fail and the numbers go into the spec; `npm run bench:desktop` prints the server-bot numbers beside the Gateway-bot numbers; the drills pass. macOS: the three days of daily use by the owner | 1.9a to 1.15, C11 | macOS |

### 1d. Connectors and plugins

Spec [0028](0028-connectors.md) §11 holds the full task table (C1 to C13). Decided 2026-11-19: connectors are built on Maru Server only, right after the core chat, and gate the three days of use. Nothing is built for them on the Gateway.

| ID | Title | Can start when | Depends on |
| --- | --- | --- | --- |
| C1 | Proof: remote MCP sign-in and calls | Now | — |
| C2 | Protocol, tables, and `maru connector` commands | Now | 0.5, 1.1 |
| C3 | MCP client and states | After C2 | C2 |
| C6 | OAuth sign-in and refresh (shares the sign-in module with 1.9a) | After C3 | C3 |
| C10 | Plugins and the shipped catalog | After C3 | C3 |
| C4 | `connector_search` and `connector_call` | When 1.4 lands | C3, 1.4 |
| C5 | Effects, `decide`, and the automatic review | When 1.5 lands | C4, 1.5 |
| C7 | Desktop: Settings → Connectors (macOS) | When 1.8 lands | C6, C10, 1.8 |
| C8 | Connect card | After C5 and C7 | C5, C7 |
| C9 | Draft card | When 1.8 lands | C5, 1.8 |
| C14 | Version 1 service plugins (Notion, Slack, Gmail, Google Calendar, Google Drive, Figma, GitHub, Cloudflare, flow) | After C6 and C10 | C1, C6, C10 |
| C11 | Routing rule and the trial check (macOS) | Before the three days of use | C8, C9, C14 |

C12 (import of the OpenClaw MCP config) is in phase 4 and C13 (`maru-brief` and `maru-mail-send` on connectors) in phase 3.

## Order and parallel work

```text
0.1 ─┬─ 0.3 ── 0.4 ──┬─ 0.8 ──────────┐
0.2 ─┘      └─ 0.5 ──┼─ 1.1 ── 1.2 ───┤
0.6 ─────────────────┘   └─ 1.3 ── 1.4 ── 1.5 ─┐
0.7 ──────────────────────────┐  └─ 1.6 ───────┼─ 1.7 ── 1.8 ── 1.10
                              └────────── 1.9b ┘   └─ 1.11, 1.13, 1.14, 1.15
                           1.1, 1.6 ───── 1.9a ── 1.10
                                           1.6 ── 1.12            all ── 1.16
C1;  0.5, 1.1 ── C2 ── C3 ─┬─ C6 ──┐
                           ├─ C10 ─┴─ C7 (+1.8) ── C8 ── C11 ── 1.16
                  C1, C6, C10 ── C14 ──────────────────── C11
                 1.4 ──────┴─ C4 ── C5 (+1.5) ─┬─ C8
                                     1.8 ──────┴─ C9 ── C11
```

- Server tasks (1.1 to 1.6, 1.9a, 1.9b, 1.12) need no desktop change and can go ahead of the desktop tasks.
- C1, C2, C3, C6, and C10 need nothing from the loop and can run now, beside 1.2 to 1.6. C6 and 1.9a share one sign-in module; whichever lands first creates it.
- Tasks marked macOS: 0.5, 0.8, 1.7, 1.8, 1.10, 1.11, 1.13, 1.14, 1.16, C7, C11. Their macOS checks can be batched: one session after 0.8, one after 1.8, one after 1.14.
- §8 Q1a (using a subscription through the vendor's CLI) is decided (2026-11-19): yes for personal use, with an API-key or other-vendor entry behind every subscription entry. If a vendor later forbids it, that vendor's task (1.9a or 1.9b) and its part of 1.10 are dropped and nothing else changes.
- §8 Q1b is decided (2026-11-19): a ChatGPT subscription uses OpenAI's token sharing and the `responses` adapter (1.9a), and a Claude subscription uses Claude Code over ACP (1.9b). 1.9a and 1.9b do not depend on each other and can run at the same time.

## Not in these phases

Workers and agent engines, `/terminal`, the `chat-completions` format, groups and bot-to-bot (phase 2); routines and `maru-brief` on a connector (phase 3); import and switch-over (phase 4); joined devices and placement (phase 5).
