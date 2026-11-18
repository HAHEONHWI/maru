# 0027. Maru Server

- Status: draft (owner decisions 2026-11-18; design for review)
- Milestone: cross-cutting (replaces the engine under M1 and M2 features)
- Issue: #323
- Related: ADR [0013](../adr/0013-replace-openclaw-with-maru-server.md), [PRODUCT.md](../PRODUCT.md) §4·§5·§7·§10·§12, [POSITIONING.md](../POSITIONING.md), specs [0026](0026-model-fallback-and-failed-turns.md) (fallback chains and failed turns; §2.2 moves them to the server)·[0002](0002-routines-and-briefings.md)·[0003](0003-approvals-and-safety.md)·[0005](0005-background-runs.md)·[0009](0009-composer-controls.md)·[0013](0013-m2-workspace-shell.md)·[0018](0018-agent-first-conversations.md)·[0019](0019-model-accounts.md)·[0020](0020-memory-and-artifacts.md)·[0021](0021-orchestrated-jobs.md)·[0024](0024-notifications-and-unread.md)·[0025](0025-recommended-ssh-workspaces.md)

## Goal

Maru runs on its own server, **Maru Server**, with a `maru` CLI. OpenClaw is removed. The server is designed around what Maru does today, not ported from OpenClaw feature by feature, so that Maru controls the whole flow from a user message to a reply, a Worker, or a routine card.

Design rules for everything below:

1. **One owner per fact.** A reply, a Worker, a routine, an unread count, or a group exists once, on the server. Clients render; they do not reconstruct.
2. **Maru owns the bot's loop; agent CLIs are Worker engines.** A bot's turn runs in Maru's own agent loop against model providers, by subscription or API key, with an ordered fallback. Claude Code, Codex, Cursor, and other agent CLIs run as Workers on any registered device.
3. **A turn never ends silently.** Every turn ends with a visible reply or a visible error that can be retried (§2.2, spec 0026).
4. **Every setting is a typed server method.** Settings in the app and the `maru` CLI, used by a person or by the orchestrator bot, call the same methods. No setting exists only in a file.
5. **Small and boring.** One process per device, one SQLite file, plain files for what people edit, tmux for long-running work. Every dependency is justified in §2.11, and §7 records what larger systems cost.
6. **Nothing is lost.** Import reads the OpenClaw data read-only and keeps the original lines.

Paths in this spec: `D/` means `apps/desktop/src/`, `B/` means `packages/openclaw-bridge/src/`.

## 1. Inventory: what Maru uses from OpenClaw today

Found by following the code on `main` (2026-11-18). The app calls 46 Gateway methods and subscribes to 9 events. Verdicts: **KEEP** (Maru Server must do it), **DROP** (not needed), **LATER** (not in the migration; listed so it is not forgotten).

A KEEP means the user-visible feature stays. It does not mean the mechanism is copied.

### 1.1 Connection, devices, auth

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 1 | WebSocket connect with challenge handshake, reconnect backoff | `B/core.ts`, `B/node.ts`, `D/main/connection/gateway.ts`, `backoff.ts` | The app stays connected and recovers | **KEEP.** Own protocol (§2.4). |
| 2 | Device identity (Ed25519), pairing approval, Gateway-issued device tokens | `B/node.ts`, `D/main/connection/device.ts` | A new device is approved once | **KEEP**, simpler: the server stores public keys only; no bearer token to seal or rotate. The same registry holds the devices that run work (§2.9). |
| 3 | Shared Gateway token, read from settings, env, or the local OpenClaw config file | `D/main/connection/config.ts`, `D/shared/connection.ts` | First connect on the same machine | **DROP.** Same machine uses the Unix socket; other devices pair with a one-time code. |
| 4 | Operator scopes (`read` / `write` / `approvals` / `admin`) and the scope fallback | `B/node.ts`, `D/main/connection/scope-fallback.ts`, `D/shared/session-settings.ts` | Controls disabled with "missing scope" | **DROP.** One owner; every paired device is the owner. |
| 5 | Client caps and advertised methods | `B/core.ts` | Feature availability | **DROP.** One protocol version number. |
| 6 | Cloudflare Access service-token headers on the upgrade and on media requests | `B/cloudflare-access.ts`, `D/main/connection/config.ts`, `D/main/local-files/gateway-media.ts` | Remote access through a tunnel | **KEEP**, client side only (§2.10). |
| 7 | Connection problem diagnosis and probe | `D/main/connection/problem.ts`, `probe.ts` | Clear connection errors, "Test connection" | **KEEP**, client side, with the new error codes. |
| 8 | A second Gateway connection only for approvals | `D/main/approvals/connect.ts`, `reopen.ts` | none | **DROP.** One connection carries everything. |
| 9 | Browser transport of the bridge | `B/browser.ts` (smoke CLI only) | none yet | **LATER.** The Web client (M5) uses the same protocol. |

### 1.2 Conversations

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 10 | Session index and change events (`sessions.list`, `sessions.subscribe`, `sessions.changed`) | `D/main/assistant/service.ts`, `state.ts`, `parse.ts` | Bot roster with preview, status, unread | **KEEP** as the bot list plus events. |
| 11 | History and live messages (`chat.history`, `sessions.messages.subscribe`, `session.message`) | `D/main/assistant/service.ts`, `parse.ts` | The conversation | **KEEP** as one ordered event log per conversation (§2.4). |
| 12 | Send (`chat.send`) with `queueMode` | `D/main/assistant/service.ts`, `D/shared/assistant.ts` | Send while the bot is working | **KEEP** queue (default) and `interrupt`, the two the UI uses. **DROP** `steer`, `followup`, `collect`. |
| 13 | Streaming reply (`chat` event: delta / final / error / aborted) | `B/core.ts`, `D/main/assistant/state.ts` | Text appears as it is written | **KEEP.** |
| 14 | Tool steps (`agent`, `session.tool` events) | `D/main/assistant/parse.ts`, `state.ts` | "Worked for" trace | **KEEP**, one step shape for every model and provider. |
| 15 | Stop (`chat.abort`) | `D/main/assistant/service.ts` | Stop button | **KEEP.** |
| 16 | Edit and resend (`sessions.rewind`) | `D/main/assistant/service.ts` | Edit a sent message | **KEEP.** The server owns the transcript, so an edit marks the later messages as replaced and runs the turn again. |
| 17 | Per-chat model, effort, permission mode (`sessions.describe`, `sessions.patch`, `sessions.create`, `models.list`) | `D/main/assistant/controls.ts`, `D/shared/session-settings.ts` | Composer controls (spec 0009) | **KEEP.** The model picker sets the head of the bot's fallback chain for that conversation (§2.2). |
| 18 | Unread flag (`sessions.patch { unread }`) plus counts kept in the desktop main process | `D/main/assistant/service.ts`, `state.ts`, `notices.ts` | Badges, NEW divider, notifications (spec 0024) | **KEEP**, moved to the server so every device agrees. |
| 19 | Reactions (`session.reactions.list` / `set`) | `D/main/assistant/service.ts`, `D/renderer/assistant/reactions.ts` | Emoji on a message | **KEEP**, for the user and for bots (§2.3). |
| 20 | Many sessions per agent, labels, delete (`sessions.create`, `sessions.patch { label }`, `sessions.delete`) | `D/main/assistant/service.ts` | Hidden old chats; group threads | **DROP** for bots (one conversation each, spec 0018). **KEEP** create / rename / delete for groups. |
| 21 | Delivery mirror, `message` tool replies, silent tokens (`NO_REPLY`, `HEARTBEAT_OK`, …), scheduler and heartbeat markers, CLI-import rows | `D/main/assistant/chatDisplay.ts`, `parse.ts`, `D/shared/sessionPreview.ts`, `D/renderer/assistant/sysEvents.ts` | None; this code hides duplicates and internal rows | **DROP.** One reply is one message. The need behind the `message` tool (progress notes, files) is `maru send` (§2.6). |
| 22 | Provenance on transcript rows (inter-session, cron, exec completion) | `D/main/assistant/parse.ts`, `D/renderer/assistant/sysEvents.ts` | System event rows (spec 0018) | **KEEP** as typed `event` messages written by the server; no text parsing. |
| 23 | Topic dividers | `D/renderer/assistant/store.ts` (renderer state only) | "New topic" | **DROP.** A bot is one session. Long context is handled by compaction (§2.2), not by the user. |
| 24 | Context compaction | inside OpenClaw | Long conversations keep working | **KEEP**, in the server: Maru's loop summarizes old context and keeps every message (§2.2). |

### 1.3 Bots, files, memory

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 25 | Agents CRUD (`agents.list` / `create` / `delete`) | `D/main/assistant/service.ts` | Roster, New bot, Delete bot | **KEEP.** |
| 26 | Bootstrap files written on create (`IDENTITY.md`, `AGENTS.md` through `agents.files.set`) | `D/main/assistant/service.ts` | A new bot's name and instructions | **KEEP** as a `bots` row plus one instructions file (§3). |
| 27 | Workspace file access (`agents.files.*` allowlist, read-only `agents.workspace.*`, `sessions.files.*` compare-and-swap) | `D/main/assistant/memory.ts`, `jobs.ts` | Memory editor, bot info work files | **KEEP** as plain list / read / write / delete inside the bot folder. Closes spec 0020 gaps 1–3. |
| 28 | Memory files (`USER.md`, `MEMORY.md`, dated journals) and the desktop cleanup timer | `D/main/assistant/memory.ts`, `memory-cleanup-runner.ts`, `D/shared/memory*.ts` | Settings → Memory (spec 0020) | **KEEP.** Layout becomes spec 0020's target layout; cleanup becomes a server job that runs with the app closed. |
| 29 | Bootstrap injection and its truncation | inside OpenClaw | The bot knows the profile and its facts | **KEEP.** The server builds the prompt with spec 0020's budget (§2.2). |
| 30 | Dreaming (journals summarized into facts) | not wired (`dreamingReady` is never set) | none | **LATER**, as an ordinary routine if wanted. |
| 31 | Shared tools and skills lists (`tools.catalog`, `skills.status`) | `D/main/assistant/account-capabilities.ts` | Settings → Account | **KEEP** the skills list. **DROP** the tool catalog; show configured MCP servers instead. |
| 32 | Agent Skills loading (`SKILL.md`) | `skills/maru-brief`, `skills/maru-mail-send`, `skills/maru-jobs` | Bots use shipped skills | **KEEP.** Skills are plain folders. Maru's loop lists them and reads one when it is used; Worker CLIs load the same folders natively (§2.2). |
| 33 | Maru Bot as an OpenClaw template, ClawHub publishing, `openclaw migrate` provider | spec 0006 only (no code) | Share a bot | **DROP.** A bot is a folder; export / import of that folder is **LATER**. |
| 34 | Grok export import into the OpenClaw file layout | `packages/memory-import` | Bring old memories | **KEEP**, retargeted to the Maru layout and `maru routine add`. |

### 1.4 Workers, runs, terminals

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 35 | Subagents (`sessions_spawn` children, `spawnedBy` rows, `sessions.send` / `sessions.abort`) | `D/main/assistant/state.ts`, `jobs.ts`, `packages/maru-jobs/src/merge.ts` | Workers of kind subagent | **KEEP** as Workers the server starts itself. |
| 36 | Worker records as workspace files with a control inbox, merged with native sources | `D/main/assistant/jobs.ts`, `packages/maru-jobs`, `skills/maru-jobs/scripts/job.mjs` | Worker dock, pane, steer / stop (spec 0021) | **KEEP** the feature. **DROP** file records, the inbox, polling, and the merge: Workers are rows with events. Closes spec 0021 gaps 1–3, 6, 8. |
| 37 | Launcher and its supervisor (tmux `maru-jobs`, `systemd-run`, reconcile from heartbeat or cron) | `skills/maru-jobs/scripts/launch.mjs`, `transcript.mjs` | Local agent Workers | **KEEP**, inside the server. The server is the supervisor, so the detached unit and `reconcile` go away. |
| 38 | Cloud and CI adapters | `skills/maru-jobs/adapters/` | Cursor Cloud and GitHub Workers | **KEEP**, rewired to `maru worker` commands. |
| 39 | Run finished → message to the owner bot (`chat.send` with an idempotency key) | `D/main/runs/notify-complete.ts` | The bot hears that its run ended | **KEEP** as a server event that starts a turn. |
| 40 | Runs, terminals, tmux attach, ssh locations | `D/main/runs/*` (Electron main; not OpenClaw) | Workspace shell (specs 0005, 0013) | **KEEP.** The server host becomes a location with terminal attach over the server. Closes spec 0021 gap 4. |
| 41 | `node.list` for the node status row and ssh suggestions | `D/main/runs/node-status.ts`, `candidates.ts` | Devices list, suggested hosts | **KEEP** as the device list with status, capacity, and installed agent CLIs (§2.9). |
| 42 | Nodes (agents acting on another machine through the OpenClaw node app) | none in Maru code | A bot runs work on another machine | **KEEP** as registered devices: Workers and terminals run on any of them (§2.9, §2.12). |
| 43 | Computer and browser tools, bot computer pane sources | `D/renderer/assistant/BotComputer.tsx` | Bot computer (spec 0018 phase 4) | **LATER.** The pane keeps working for Workers; tool sources return when Maru's loop gets those tools. |

### 1.5 Routines

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 44 | Cron read and control (`cron.list`, `cron.update`, `cron.run`, `cron.runs`) | `D/main/assistant/service.ts`, `schedule.ts`, `D/shared/routine-schedule.ts` | Upcoming routines, enable, edit time, run now | **KEEP** as the routines API. |
| 45 | Routine creation by the bot (cron tool); none from the UI | inferred from `D/renderer/assistant/store.ts` ("Routine created") | "Make this a routine" | **KEEP**, as `maru routine add`, and also from the UI. |
| 46 | Schedules as cron expressions, `every`, `at`, with a timezone | `D/main/assistant/schedule.ts` | Weekday chips and times | **KEEP** as structured schedules (§2.5). **DROP** free-form cron expressions. |
| 47 | Isolated run sessions (`:cron:<id>`), announce delivery to `:briefing`, session-key heuristics | `D/shared/assistant.ts`, `D/main/assistant/service.ts` | Routine cards in the Briefings tab | **KEEP** the cards. **DROP** announce and key matching: a run writes one card. |
| 48 | Heartbeat | `skills/maru-jobs/SKILL.md` (reconcile), marker stripping | none | **DROP.** |
| 49 | Hooks and webhooks (event-triggered routines) | specs 0002 and 0006, `packages/memory-import` (proposal text only) | Instant alerts on new mail | **LATER.** Today's alerts are a 30-minute routine. |

### 1.6 Approvals and permissions

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 50 | Exec approvals (`exec.approval.*`, `approval.resolve`) | `B/core.ts`, `D/main/approvals/*` | Approve or deny a command | **KEEP.** |
| 51 | Plugin approvals (`plugin.approval.*`) and the planned risk table in a Maru plugin | `B/core.ts`; spec 0003 (plugin never built) | Approve a risky tool call | **DROP** as a second kind. One approval kind covers any tool call; the policy is a server function (§2.6). |
| 52 | `allow-always` | accepted by the bridge, not offered in the UI | none | **LATER.** |
| 53 | Approval audit log (desktop-local JSONL) | `D/main/approvals/audit.ts` | Record of decisions | **KEEP**, on the server, for every device. |
| 54 | Permission modes (`permissionMode`: `read-only`, `guarded`, `workspace`, `full`, plus Default) | `D/shared/session-settings.ts`, `D/renderer/assistant/ChatControls.tsx` | The five permission modes | **KEEP** (§2.6). |
| 55 | Mail send gated by an exec approval that shows the draft | `skills/maru-mail-send` | Approve the exact draft | **KEEP.** The command is on the always-ask list in every mode except Full access. |

### 1.7 Models and accounts

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 56 | Model catalog (`models.list`) | `D/main/assistant/controls.ts` | Model and effort pickers | **KEEP**, listed live per account and cached (§2.2). |
| 57 | Subscription login through the Gateway (`models.authLogin`, `wizard.next`, `wizard.cancel`) | `D/main/assistant/model-accounts.ts` | Sign in to a subscription | **KEEP** sign-in, **DROP** the wizard: a typed sign-in flow per provider, started from Settings or by the bot (§2.2). |
| 58 | API keys and compatible base URLs (`models.authSetApiKey`, `models.authLogout`, `config.patch`) | `D/main/assistant/model-accounts.ts` | Add, rotate, remove a key | **KEEP**, in a sealed store (§2.2). |
| 59 | Status, test, refresh (`models.authStatus`, `models.probe`, `models.authRefresh`) | `D/main/assistant/model-accounts.ts` | Account health, Test | **KEEP** as list and test. Refresh is not needed. |
| 60 | Provider list (`anthropic`, `openai`, `google`, `xai`, `openrouter`, `openai-compatible`) | `D/shared/model-accounts.ts` | Providers in Add account | **KEEP** as provider adapters in Maru's loop (§2.2). |
| 61 | Generic config RPC (`config.get`, `config.patch`) | `D/main/assistant/agent-to-agent.ts`, `model-accounts.ts` | none directly | **DROP.** Settings are typed methods (§2.4). The per-bot fallback chain that spec 0026 saves through `config.patch` becomes `bot.update`. |

### 1.8 Media

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 62 | Media download over HTTP with bearer auth, three route shapes, local cache | `D/main/local-files/gateway-media.ts`, `D/shared/local-files.ts` | Images and files in replies | **KEEP** as one route (§2.8). |
| 63 | Upload as base64 inside `chat.send` (20 MB each) | `D/main/assistant/service.ts` | Attach files | **KEEP** the feature; upload is an HTTP request. |
| 64 | `MEDIA:` lines and `message` tool media arguments | `D/main/assistant/agentMedia.ts` | Bot sends a file | **DROP.** `maru send --file`. |

### 1.9 Bot-to-bot, channels, integrations

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 65 | Bot-to-bot messages (`sessions_send` tool, `tools.agentToAgent` config) | `D/main/assistant/agent-to-agent.ts`, `parse.ts` | Bots message each other (spec 0018) | **KEEP** as `maru bot message`. Always available; no config switch. |
| 66 | Groups: coordinator session, members in one device's `localStorage`, a text preamble on every post | `D/shared/groups.ts`, `D/renderer/assistant/groupPreamble.ts` | Group chats of up to 6 bots | **KEEP**, with membership on the server and no preamble. |
| 67 | Chat channels (Discord for notifications and approvals) | PRODUCT.md §3, spec 0003 (no code) | Approve from Discord | **DROP**, entirely. No chat channel and no outbound notifier. |
| 68 | Google and iCloud through host CLIs and scripts | `skills/maru-brief`, `skills/maru-mail-send` | Briefings, mail | **KEEP**, unchanged. They never went through the Gateway. |
| 69 | MCP servers whose sign-in the Gateway holds (flow, Figma) | `skills/maru-brief/SKILL.md` | flow tasks in the briefing | **KEEP** as MCP servers added through typed settings and called by Maru's loop; sign in once more after the switch. |
| 70 | Plugins, the planned Maru OpenClaw plugin | PRODUCT.md §5 (never built) | none | **DROP.** |
| 71 | Tool output secret scrubbing | spec 0003 (OpenClaw feature) | Secrets do not reach transcripts | **KEEP**, as the redaction Maru already applies to Worker output, run on every stored tool result. |
| 72 | Install and update of the server (`openclaw update`) | README, PRODUCT.md §7 | Set up the home server | **KEEP** as `maru` install. Self-update is **LATER**. |

**Counts:** 72 items. KEEP 53 · DROP 14 · LATER 5. (Items with a split verdict count under the first verdict named.)

What the migration removes from the desktop app, measured on `main` (2026-11-18): `chatDisplay.ts` (551 lines) and `parse.ts` (861), `scope-fallback.ts`, `agent-to-agent.ts`, the wizard half of `model-accounts.ts`, `jobs.ts` (480), `approvals/connect.ts` and `reopen.ts`, `runs/node-status.ts`, the topic-divider state in `D/renderer/assistant/store.ts`, and `packages/openclaw-bridge` (about 1,170 lines without tests).

## 2. Architecture

```text
 Desktop / Web / iOS                        maru CLI (person or bot)
        │  WebSocket + HTTP                       │  Unix socket
        ▼                                         ▼
 ┌──────────────────── maru serve on the primary device ─────────────────────┐
 │ protocol │ conversations │ agent loop  │ workers   │ routines │ approvals   │
 │ devices  │ unread/notice │ + providers │ placement │ scheduler│ + settings  │
 │                SQLite (maru.db)   ·   files (bots/, media/, runs/)          │
 └───────┬─────────────────────┬──────────────────────────┬──────────────────┘
         │ HTTPS               │ tmux                     │ the device dials in, or ssh
         ▼                     ▼                          ▼
   model providers       Workers, terminals        other devices (maru serve --join):
   (subscription, key)   (claude, codex, …)        Workers, terminals, capacity, cache
```

### 2.1 Process model

- **One daemon per device:** `maru serve`. On the **primary** device it owns the database and the files. On any other work device the same binary runs as `maru serve --join`: it keeps only a cache, dials the primary, and runs Workers and terminals when asked (§2.9). Each is a user-level service (systemd user unit or launchd agent) written by `maru service install`, never root.
- **One CLI:** `maru`. The same binary. Every subcommand except `serve` is a client of the local daemon over a Unix socket in the data directory (mode 0600). File permissions are the authentication on the same machine.
- **Two listeners:** the Unix socket (CLI, bot tools) and `127.0.0.1:<port>` (clients and joined devices; HTTP and WebSocket upgrade on one port). The server never binds a public address by itself (§2.10).
- **Children:** the commands a bot's tools run, tmux for Workers and terminals, and one vendor CLI process per turn only for an account that is reached through that CLI (§2.2). No worker pool, no queue service.
- **Restart safety:** a user message and every tool call are stored before they run. A turn that was running when the server stopped ends as `interrupted`, with Retry. A tool call with no stored result is recorded as failed and is never run again by the server on its own. Workers live in tmux, so they survive; the daemon reattaches by tmux target on start.

`maru` commands (a person and a bot use the same ones; each is one protocol method from §2.4):

| Command | Does |
| --- | --- |
| `maru serve [--join <primary>]`, `maru status`, `maru doctor`, `maru service install` | Run and check the daemon |
| `maru bot ls / add / set / rm`, `maru bot message <bot> <text>` | Bots and their settings (fallback chain, effort, permission mode, device); bot-to-bot message |
| `maru send [--file <path>] [--progress \| --quiet] <text>`, `maru react <message> <emoji>` | A bot posts a message, a file, or a reaction in its current conversation |
| `maru worker start [--device <d>] [--engine <e>] / update / finish / inbox / ls / steer / stop` | Workers |
| `maru routine ls / add / edit / rm / run` | Routines |
| `maru device ls / add / pair / pin / revoke` | Devices, capacity, and pins |
| `maru agent ls / connect / disconnect` | Agent CLIs on each device |
| `maru account ls / add / rm / test`, `maru model ls / refresh` | Model accounts and the model list |
| `maru import openclaw [--from <dir>] [--dry-run]`, `maru backup <file>` | Import and backup |

### 2.2 How bots run

**Maru's loop.** A turn is a loop inside the daemon: build the context, call a model, stream the reply, run the tool calls it asks for, repeat until it stops asking or reaches the step limit. The loop is the only bot runtime. It is not tied to one vendor, so a user whose main subscription is ChatGPT is served the same way as one on Claude. §7 explains why Maru builds this instead of driving one vendor's CLI.

- **Each step loads from the database.** The loop holds no state that is not stored, so a restart, a retry, and a fallback all continue from the last finished step.
- **Tools are few:** `read`, `write`, `edit`, `search`, `shell`, `history` (search and read older messages of the same conversation), plus the tools of MCP servers added in Settings. Everything Maru-specific is the `maru` CLI, run through `shell` (below). A short tool list keeps the fixed part of every request small (§7 measures 35–56 KB in other systems).
- **Step limit:** at the limit the loop makes one last call with tools turned off, so the turn ends with an answer.

**Provider adapters.** One small interface per wire format, not per vendor:

```ts
interface Provider {
  wire: 'messages' | 'responses' | 'chat-completions' | 'cli'
  models(account: Account): Promise<ModelInfo[]>       // ids, effort levels, context size
  stream(request: ModelRequest, account: Account): AsyncIterable<ModelEvent>  // text delta, tool call, usage, done
  classify(error: unknown): FailureClass                // drives retry and fallback
}
```

- The three HTTP formats cover `anthropic` (`messages`), `openai` (`responses`), and `google`, `xai`, `openrouter`, and `openai-compatible` (`chat-completions`). Phase 0 confirms each provider against its own documentation.
- **`cli`** is for a subscription whose vendor offers sign-in only through its own CLI. The CLI is used as a model: its built-in tools are turned off and Maru's tools are offered to it over MCP, so the transcript, the permissions, and the fallback stay Maru's. Phase 0 proves this with Claude Code before phase 1 depends on it.

**Accounts.** An account is a provider, a kind, and a label. A bot may use several.

| Kind | Where the secret lives | What Maru Server does |
| --- | --- | --- |
| Subscription, direct sign-in | `secrets.enc` on the primary | Runs the provider's published sign-in flow (the app opens the browser; the bot can start the flow but never sees the token), refreshes the token, and calls the provider itself. Only for providers that publish such a flow for other programs (§8 Q1). |
| Subscription, through the vendor CLI | That CLI's own credential store on the primary | Reads status through the `cli` adapter. "Sign in" opens a terminal pane running the CLI's login command. The server never sees the credential. |
| API key (BYOK), with an optional base URL | `secrets.enc`: AES-256-GCM, with the key from, in order, a systemd credential, the macOS Keychain, or a passphrase given to `maru unlock` | Decrypts in memory for the request, never returns it over the protocol, never logs it. The key is typed into the app or the terminal by the user, never passed through a model. |
| No key source available | — | The server refuses to store secrets and says why. No plain-text fallback (same rule as ADR 0006). CLI sign-ins still work. |

**Model list.** `model.list` returns, per account, the models that account can use now. The server asks the provider (or the CLI) for the list, stores it with the time it was fetched, and refreshes it when an account changes, on `model.refresh`, and once a day. When the provider cannot be reached the stored list is served with its age. A provider with no list endpoint uses the list shipped with its adapter, marked as built in. Settings and the composer model picker read this one list.

**Fallback chain.** Spec 0026 defines what the user sees: the per-bot chain editor, the failed-turn row, and Retry. This section moves the mechanism into the server and tightens it. Each bot has an ordered chain of `{ account, model }` entries: one primary and up to 8 fallbacks. The composer picker puts its choice at the head of the chain for that conversation; the rest of the chain still stands behind it (§8 Q5).

| Failure | Examples | What the loop does |
| --- | --- | --- |
| Transient | rate limit with a short wait, overload, 5xx, network error, cut stream, no event for 120 seconds | Retry the same entry up to 3 times: wait 2 seconds, doubling to 30, or the provider's `Retry-After` up to 60 seconds. Then the next entry. |
| Entry unusable | sign-in expired, key rejected, plan or quota limit, billing, model not found | The next entry at once. The entry is skipped until the provider's reset time, or for 10 minutes when none is given; an account that needs sign-in is skipped until it is fixed and is flagged in Settings. |
| Context too long | | Compact once and retry the same entry, then the next entry. |
| Request rejected | content refusal, invalid request | No fallback. The turn ends as `error`. |

- A fallback continues the same turn from the last finished step, because the transcript is the server's and not the model's. Text from the failed attempt is discarded. The next turn starts again from the head of the chain.
- **No silent stop.** `conversation.send` stores the message and returns a turn id before any model call. Every turn ends in exactly one of `done`, `error`, `stopped`, `interrupted`, and each end writes a row the client draws. While the loop retries or switches, the `turn` event says so ("Retrying 2/3", "Switching to …"). A switch leaves an `event` row that names the model that answered and why. When the chain is exhausted the `error` row lists every attempt (model, account label, reason), offers **Retry** and **Change model**, and a `notice` is sent. A routine run uses the same path and writes an error card.
- A bot with one entry is allowed; Settings warns that it cannot answer when that model fails (spec 0026).

**One session, bounded context.** A bot has one conversation and no "New topic". When the context comes within about 15% of the model's window, the loop summarizes the oldest part into a stored rolling summary and keeps the recent messages word for word. Every message stays in the database and in the UI, and the bot can look further back with `history`. The summary is model-neutral, so a fallback model continues with the same context.

**Instructions.** For each turn the server composes, in order: the bot's instructions file, the shared profile, the bot's facts, and a short fixed section that describes the `maru` commands. It applies spec 0020's budget (about 20,000 characters; profile and facts soft caps) and tells the user when something was cut. The files stay the source of truth; nothing is copied into a database.

**Skills.** Account-wide skills live in `skills/` in the data directory as standard `SKILL.md` folders. The loop puts each skill's name and description in the context and reads the body when the bot uses it. The same folder is linked where Worker CLIs look for skills. The shipped skills move there unchanged, plus one new skill, `maru`, that teaches a bot the commands in §2.1.

**Bot tools are the `maru` CLI.** A bot posts progress, sends a file, reacts, starts a Worker, adds a routine, or messages another bot by running `maru …` through `shell`. The server puts a per-turn token in the command's environment so it knows which bot and conversation is calling. The permission policy always allows the `maru` commands that only touch the bot's own conversation and Workers; §2.6 covers the ones that change settings.

### 2.3 Conversations, messages, Workers

- **One conversation per bot.** Kinds: `main` (one per bot), `briefing` (one per bot; routine cards only), `group` (owned by the coordinator bot), `worker` (one per Worker that has its own transcript).
- **Messages are rows** with a per-conversation sequence number. Kinds: `user`, `assistant`, `step` (one tool call with status and a short result), `event` (typed system event: routine created, bot-to-bot message, Worker started, model switched, turn failed or interrupted), `card` (a routine result).
- **A turn** is one run of the loop. It has a start, steps, zero or more assistant messages, the list of model attempts, and an end. The server knows turn boundaries exactly, so unread counts and notifications need no settle window.
- **Reactions** are rows: message, who (the user or a bot), emoji. The user reacts from the app; a bot reacts with `maru react`. A reaction the user adds to a bot's message is given to that bot as one line at its next turn. A reaction never starts a turn.
- **Edit and resend** marks the messages after the edited one as replaced (kept, not shown) and runs the turn again.
- **Workers are first-class rows**, not files and not sessions. A Worker has an owner bot, the conversation that started it, a kind, an engine, a status, a device and folder, why it was placed there (§2.12), an optional tmux target, an optional transcript conversation, and capabilities. Kinds and statuses stay as in spec 0021, minus `subagent` and `cron`: a delegated agent is `local-agent` wherever it runs, and routine runs are shown from the routines table.
  - **Engines** are the agent CLIs: `claude`, `codex`, and `cursor` first, started in tmux by the launcher Maru already has. An engine adapter is a description, not a harness: how to detect the CLI and its version, how to read its sign-in status, the launch command, and how the permission mode maps to its flags. Controls a CLI cannot honour are hidden, as today. Other CLIs that speak the Agent Client Protocol (for example Grok Build and opencode) join through one generic adapter in phase 5.
  - The daemon on the Worker's device creates the run folder (spec 0005 format), opens the tmux window, starts the CLI, and watches it. Steer writes to the agent's input; stop and take control are the existing tmux paths.
  - External writers (cloud and CI adapters) call `maru worker start / update / finish`. Steer and stop requests for them are delivered when the adapter asks (`maru worker inbox`), so adapters keep no file protocol.
  - A status change is an event to clients and, when the Worker ends, a turn for the owner bot.

### 2.4 Client protocol

One WebSocket per client, JSON text frames, plus plain HTTP for bytes. Joined devices use the same connection.

```text
→ { "id": 7, "method": "conversation.send", "params": { … } }
← { "id": 7, "ok": true, "result": { … } }     or   { "id": 7, "ok": false, "error": { "code": "…", "message": "…" } }
← { "event": "message", "seq": 4182, "data": { … } }
```

- **Resume instead of backfill.** Every event has a server-wide `seq`. A client connects with the last `seq` it applied and receives everything after it, or a `reset` when that is too old. The client keeps no de-duplication logic.
- **Streaming.** `message.delta` events carry text for a message id that a later `message` event completes. A delta is never stored; a reconnecting client gets the text so far in the `turn` snapshot.
- **Safe to send twice.** A method that changes something takes a client-made key; the server applies it once.
- **Version.** One integer, checked at connect. No capability negotiation.
- **Settings parity.** Every setting is one method in this table. The Settings screens and the `maru` commands in §2.1 are two callers of the same method, and a test fails when a settings method has no `maru` command. `config.json` holds only what the daemon needs before it can open the database (port, data directory).

| Area | Methods | Events |
| --- | --- | --- |
| Connect | `hello` (protocol version, device signature, last `seq`) | `reset` |
| Bots | `bot.list / create / update / delete` (name, fallback chain, effort, permission mode, allowlist, device), `bot.files.list / read / write / delete` | `bot` |
| Conversations | `conversation.read` (page by `seq`), `conversation.send`, `conversation.stop`, `conversation.retry`, `conversation.edit`, `conversation.settings` (model, effort, permission), `conversation.markRead`, `message.react`, `group.create / update / delete` | `message`, `message.delta`, `turn`, `read`, `reaction` |
| Workers | `worker.list / start / steer / stop / dismiss` | `worker` |
| Routines | `routine.list / create / update / delete / run` | `routine`, `routine.run` |
| Approvals | `approval.list / resolve` | `approval` |
| Models | `account.list / add / remove / test`, `model.list / refresh`, `skill.list`, `mcp.list / add / remove` | `account`, `model` |
| Devices | `device.list / add / rename / revoke`, `agent.list / connect / disconnect`, `pin.list / set / clear` | `device`, `agent` |
| Terminals | `run.list / start / stop`, `terminal.open` (returns a ticket) | `run` |
| Notices | — | `notice` (reply finished, turn failed, Worker finished or failed, needs input, approval needed) |

HTTP routes: `GET /healthz`; `POST /pair` (one-time code + public key); `PUT /media` and `GET /media/<id>`; `GET /terminal/<ticket>` (WebSocket, binary frames, one per attached terminal so terminal bytes never share the control connection).

Notifications stay a client decision (focus, mute, sound; spec 0024). The server sends one `notice` per finished turn; the client decides whether to show it.

### 2.5 Routines and briefings

- A routine is a row: bot, name, prompt, schedule, enabled, last and next run.
- **Schedules are structured**, matching what the UI edits: `weekly { days, times, tz }`, `every { minutes }`, `once { at }`. No cron parser.
- **Scheduler:** one timer in the primary's daemon, set to the next due time. On start it runs a routine once if its time passed while the server was down and it is less than an hour late; otherwise it records `skipped`.
- **A run** is a turn in the bot's `briefing` conversation that starts from the bot's instructions and memory, not from the main conversation's history. Its final text becomes one `card`. A run with nothing to say ends with `maru send --quiet` and produces a quiet line; there are no magic reply tokens. A failed run writes an error card (§2.2).
- **Create, edit, delete** from the UI and from the bot (`maru routine …`). Each change writes an `event` into the bot's main conversation.
- Server housekeeping (memory cleanup, Worker retention, media garbage collection, model list refresh) is one internal daily job, not routines.

### 2.6 Tool execution and permissions

Maru's loop runs the tools, so one function decides every call before it runs:

```ts
decide(mode, request /* tool, paths, command */, bot) → 'allow' | 'deny' | 'ask'
```

| Mode (label) | Reads | Writes | Commands |
| --- | --- | --- | --- |
| Default | The bot's configured mode, one of the four below | | |
| `read-only` (Read only) | allow | deny | deny |
| `guarded` (Ask first) | allow | allow inside the bot folder and the run's working folder | allow if on the bot's allowlist, else `ask` |
| `workspace` (Auto review) | allow | as `guarded` | a short review call to the bot's model decides; what it does not clear becomes `ask` |
| `full` (Full access) | allow | allow | allow; pending approvals are cancelled (spec 0009) |

- All five modes work with every model, because the check is Maru's and not a vendor's. For a Worker, the mode maps to the engine's own flags, and a mode the engine cannot enforce is hidden.
- An **always-ask list** (mail send, publish, delete outside the bot folder) wins over every mode except Full access. This is where spec 0003's risk table lives.
- **Settings changed by a bot.** Only the orchestrator bot (the default bot) may call the settings commands. Adding or revoking a device, adding or removing an account, connecting an agent, raising any bot's permission mode, and changing another bot always create an approval, in every mode including Full access, because they change who can act. Choosing a model, editing a fallback chain, and setting a pin are allowed and leave an `event` row.
- **`ask` creates an approval:** bot, conversation, tool, a readable summary, the exact command or arguments, expiry. It goes to every connected client. `approval.resolve` takes `allow-once` or `deny`. The decision, who made it, and expiry go to the audit table (metadata only). An approval nobody answers expires as `deny`, so a routine never waits forever.
- Full access needs the same confirmation as today. There are no scopes; any paired device may choose it.
- The loop has no sandbox. `shell` commands are limited by the mode, the allowlist, and approvals, not by the operating system (§6).

### 2.7 Workspace, terminal, tmux, ssh

- The run and terminal code in `D/main/runs/` (tmux targets, run folders, discovery script, ssh options, attach) moves into a shared package, `packages/runner`, with no Electron imports. The desktop main process and the daemon both use it.
- **Locations are devices.** A location is a registered device plus a folder (§2.9). The desktop app still opens "this computer" from its own process, so a terminal works with no server.
- **Terminal attach through the server:** `terminal.open` returns a short-lived ticket; the client opens `/terminal/<ticket>`; the daemon on that device runs the same read-only or control tmux attach the desktop runs today, in a pty, and the primary relays the bytes. Web and iOS get remote terminals with no new design.
- ssh stays the system `ssh` client with `BatchMode`, a control socket, and no stored keys or passwords (ADR 0007). The server never accepts a host key for the user.

### 2.8 Media

- A file is stored once by content hash under `media/` with a row (name, type, size, conversation). Messages reference media ids.
- Upload: `PUT /media` (streamed, 100 MB limit to fit the tunnel limit in PRODUCT.md §5.1), then `conversation.send` with the ids. Download: `GET /media/<id>` with the device signature header or a short-lived signed query for image tags.
- A bot sends a file with `maru send --file <path>`; the server copies it in. Unreferenced media is removed by the daily job after a grace period.

### 2.9 Devices

A device is a machine the user registered. It can show Maru (a client), run work, or both.

| Kind | What runs there | How it is reached |
| --- | --- | --- |
| **Primary** (exactly one) | `maru serve` with the database, files, and secrets; the agent loop; the scheduler | Clients and joined devices connect to it |
| **Joined** | `maru serve --join`: Workers, terminals, a settings cache | It dials the primary, through the same tunnel as a client |
| **ssh** | Nothing from Maru; Workers and terminals over ssh | From a device that runs Maru and has the host in its ssh config |
| **Client only** | The app (desktop, web, phone) | It dials the primary |

- **Register.** Settings → Devices → Add, `maru device add`, or the orchestrator bot (with an approval, §2.6). A joined device or a client is paired with a one-time code that expires in ten minutes: it sends the code and its Ed25519 public key to `/pair`, and the server stores the key and a name. An ssh device is added by its host alias and probed with the existing discovery script.
- **Connect.** The server sends a nonce; the device signs it. The server stores no shared secret, so a leaked database cannot be replayed as a login. The desktop app keeps its sealed identity from ADR 0006.
- **The primary holds the settings and the data.** It should be the machine that is always on (§8 Q2). Moving it is `maru backup`, a restore on the new machine, and pairing again; automatic hand-over is LATER.
- **Every other device caches.** A joined daemon and each client app keep a read-only copy of the settings (bots, accounts without secrets, model lists, devices, agents, pins) and of recent conversation events, filled through `seq` resume.
  - **Offline:** cached settings and history stay readable, local terminals work, and Workers already running on the device keep running. Their events are stored locally.
  - **Not offline:** a new bot turn or a settings change needs the primary and is refused with a clear "primary unreachable" state. There are no offline edits, so there is nothing to merge.
  - **On reconnect:** the device resumes from its last `seq` and sends the stored Worker events, each with an id so it is applied once.
- **Capacity.** A joined device reports cores, load, total and free memory, and running Workers every 30 seconds. An ssh device is probed when a job is placed, and the answer is kept for a minute.
- **Agents.** Each device reports the agent CLIs it has: name, version, whether it is signed in. `agent.connect` enables one as a Worker engine on that device. Signing in is the CLI's own login, run in a terminal pane on that device.
- **Device to device.** Devices never need a route to each other. The primary relays: a Worker on one device is steered by a bot whose turn runs on the primary, and its result can start a Worker on another device.
- **Secrets stay on the primary.** A Worker on another device that needs an API key receives it in its process environment for that job, over the signed connection. It is never written to that device's disk or cache.
- **Revoke:** `maru device revoke <id>` or from any paired device. A revoked device is disconnected at once. All paired devices are the owner; read state, approvals, and settings are shared.

### 2.10 Remote access

The server listens on loopback only. PRODUCT.md §5.1 stays as decided, with the server in place of the Gateway:

- **Cloudflare Tunnel + Access** for app traffic and for joined devices outside the home network. Clients keep sending the Access service-token headers they send today. The device signature is the second lock.
- **Tailscale** for administration, and as a simple alternative for app traffic (`tailscale serve` to the loopback port).
- The server keeps the connection alive with a ping every 25 seconds and keeps streaming responses moving, as §5.1 requires. Verifying the Access JWT on the server is LATER; the signature check already rejects unknown devices.

### 2.11 Dependencies

| Dependency | Why | Why not something else |
| --- | --- | --- |
| Node.js 24 | Already required by the repo; one language for server, CLI, desktop, shared types | A second language would split the protocol types and the runner code |
| SQLite through `node:sqlite` | One file, transactions, ordered event log, full-text search for `history`; built into Node | Postgres is a second service to run; JSONL files cannot answer "what changed since `seq`" cheaply. If `node:sqlite` is not stable enough on the pinned Node, `better-sqlite3` is the fallback (decide in phase 0) |
| Built-in `fetch` for model providers | Three wire formats, each a few hundred lines with streaming | A multi-provider SDK hides the error details that retry and fallback need, and §7 shows a general provider layer growing to tens of thousands of lines |
| `ws` | Node has no built-in WebSocket server | Small, widely used; a framework would bring routing Maru does not need |
| `@modelcontextprotocol/sdk` | Calling MCP servers (flow, Figma) and offering Maru's tools to a `cli` account | The protocol is not worth writing again |
| `node-pty` | Terminal attach needs a pty | Already a desktop dependency |
| tmux, ssh (system tools) | Long-running work that survives the server; remote hosts | Already required (spec 0022) |
| Agent CLIs (`claude`, `codex`, `cursor-agent`, …) | Worker engines, and the model for a `cli` account | Installed and signed in by the user; never bundled; a bot with API-key or direct sign-in accounts needs none |

Not used: a web framework, an ORM, a job queue, a cron library, a message broker, a plugin system, containers.

Code layout: `packages/protocol` (types and validators shared by server and clients), `packages/runner`, `packages/server` (the daemon, the loop, the provider adapters, and the CLI), and `packages/maru-jobs` reduced to the Worker types.

### 2.12 Work placement

A Worker runs on one device. The choice uses these inputs:

| Input | Source |
| --- | --- |
| User pins | For this job (chosen in the app or said to the bot), for a workspace, for a bot |
| The bot's choice | `maru worker start --device <d>`, made after reading `maru device ls` |
| Engine | Is the agent CLI installed, connected, and signed in on the device (§2.9) |
| Workspace | Does the folder or repository already exist on the device |
| Capacity | Free memory, load per core, running Workers |
| Reachability | Is the device online now |

Decision order:

1. **Filter.** Keep the devices that are online, have the engine ready, and can reach the workspace. A device below the engine's memory floor is dropped.
2. **A pin for this job** decides. If that device was filtered out, the job does not start and says why. A pin is never replaced silently.
3. **A standing pin** (workspace, then bot) decides in the same way.
4. **The orchestrator bot's choice** is used when it named a device and the device passed the filter.
5. **Automatic:** prefer a device where the workspace already exists; then the most free memory, then the lowest load per core; on a tie, the primary.

- No device left: the Worker is created as `needs-input` with the reason and the choices ("sign in to Codex on the home server", "choose another device").
- The Worker row stores where it ran and why ("pinned by you", "chosen by the bot", "most free memory"), and the dock shows it.
- A running Worker does not move. Moving is stop and start again.
- Bot turns run on the primary and are not placed.

### 2.13 What changes in the app

UI detail goes into DESIGN.md and the feature specs in the phase that builds each item; this list fixes the scope.

- **Removed:** the "New topic" action (composer `+` menu, shortcut, palette) and topic dividers (spec 0018). Dividers saved on a device are not imported. The Gateway connection form, scopes, and the "missing scope" states. Discord, everywhere.
- **Conversation:** one continuous thread per bot. Imported older chats appear in time order above today's messages. The failed-turn row and Retry stay as spec 0026 defines them; the row now lists each attempt, and a model switch shows as a small event line.
- **Composer:** the model picker reads `model.list` (grouped by account, with the list's age when it is stale). Reactions stay.
- **Settings → Models:** accounts (subscription or API key, add, test, remove) and each bot's fallback chain (spec 0026's editor, reading and saving through `bot.update`).
- **Settings → Devices:** the registered devices with kind, online state, capacity, agent CLIs and their sign-in state; add, rename, revoke; pins.
- **Workers:** a device chip with the placement reason; a device and engine choice when the user starts a Worker.
- **Offline on a non-primary device:** a banner, read-only settings, cached history.

## 3. Data model and import

### 3.1 On-disk layout

```text
<data dir>/                  # default ~/.maru, override MARU_HOME
  config.json                # only what the daemon needs before the database opens (port)
  maru.db                    # SQLite, WAL mode; on a joined device, the cache
  secrets.enc                # sealed API keys and sign-in tokens (primary only; absent when no key source exists)
  server.sock                # CLI and bot tools
  profile.md                 # shared user profile (was USER.md)
  skills/<name>/SKILL.md     # account-wide skills
  bots/<bot id>/
    instructions.md          # was AGENTS.md + SOUL.md + IDENTITY.md
    memory/facts.md          # was MEMORY.md
    memory/episodic/YYYY-MM-DD.md
    memory/sites/  work/  artifacts/  shared/     # spec 0020
  media/<aa>/<sha256>
  runs/<run id>/             # spec 0005 run folders (already the Worker default)
  logs/
  import/openclaw-<date>/    # import report and anything that was not mapped
```

People and bots edit the Markdown files directly; the server reads them at the start of each turn. Everything else, including every setting, is in the database.

### 3.2 Tables

| Table | Key columns |
| --- | --- |
| `bots` | id, name, orchestrator flag, fallback chain (JSON), effort, permission mode, allowlist, device pin, created, archived |
| `conversations` | id, bot, kind (`main` / `briefing` / `group` / `worker`), title, model override, effort, permission mode, context summary, summarized-through `seq`, read-through `seq`, unread count |
| `group_members` | conversation, bot, role |
| `messages` | conversation, `seq`, kind, author bot, text, data (JSON), turn, replaced-by, created, `raw` (original imported line, else null) |
| `reactions` | message, actor (user or bot), emoji, created |
| `turns` | id, conversation, status, started, ended, attempts (JSON: account, model, outcome), error |
| `media` | id (hash), name, type, size, conversation, created |
| `accounts` | id, provider, kind (direct sign-in / CLI sign-in / API key), label, base URL, status, skip-until |
| `models` | account, model id, name, effort levels, context size, fetched at |
| `devices` | id, name, kind (primary / joined / ssh / client), public key or ssh alias, paired, last seen, revoked, capacity (cores, memory, free memory, load, Workers, measured at) |
| `agents` | device, engine, version, signed in, connected, checked at |
| `pins` | scope (workspace / bot), reference, device |
| `mcp_servers` | id, name, transport, command or URL |
| `workers` | id, bot, started-by conversation, kind, engine, status, title, progress, device, folder, placement reason, tmux target, transcript conversation, capabilities, links, started, updated |
| `routines`, `routine_runs` | id, bot, name, prompt, schedule (JSON), enabled, next run; run status, card message, started, ended |
| `approvals` | id, bot, conversation, tool, summary, detail, status, expires, decided by, decided at |
| `events` | `seq`, type, ref (the outbound log that resume reads; trimmed after 30 days) |
| `audit` | time, actor (device or bot), action, target (metadata only) |

Backup is `maru backup <file>`: a consistent SQLite copy plus the data directory without `secrets.enc`, `server.sock`, and `logs/`.

### 3.3 Import from OpenClaw

`maru import openclaw` runs on the server host and reads the OpenClaw state directory **read-only**. It never changes or deletes it; that directory is the rollback. `--dry-run` prints the report without writing. The import can run again: every imported row carries its source id, so a second run adds only what is new.

| OpenClaw data | Becomes | Notes |
| --- | --- | --- |
| Agents (id, name, identity) | `bots` rows, same ids | The old primary model and fallbacks (spec 0026) become the bot's chain when matching accounts exist; otherwise the report lists them |
| `AGENTS.md`, `SOUL.md`, `IDENTITY.md` | `instructions.md`, concatenated under headings | Originals copied to `import/` |
| `USER.md` | `profile.md` | If agents hold different copies, the default bot's wins and the others go to `import/` for a manual merge |
| `MEMORY.md`, `memory/YYYY-MM-DD*.md` | `memory/facts.md`, `memory/episodic/` | Byte-for-byte |
| Other workspace files (`work/`, `artifacts/`, …) | Same relative paths in the bot folder | `work/jobs/*.json` become finished `workers` rows |
| Main session transcript | The bot's `main` conversation | Roles and tool calls mapped; mirror rows, silent tokens, and scheduler prompts are skipped as messages but kept in `raw`; saved failed entries become failed turns |
| Older Maru chats (`agent:<id>:maru-…`) | Merged into `main` in time order, with no divider | A bot is one session, for history too. The first compaction after import summarizes them |
| Briefing and cron run sessions | `card` messages in the `briefing` conversation | |
| Group sessions | `group` conversations | Member lists come from the desktop app's local group store, sent once at switch-over |
| Subagent sessions | Finished Workers with a transcript conversation | |
| Cron jobs | `routines` | Expressions the structured schedule can hold are converted; the rest are imported disabled with the original expression in the report |
| Session media | `media/` | Referenced files only |
| Reactions | `reactions` rows | |
| Model credentials | **Not imported** | Secrets are never copied. The report lists the accounts to sign in to again |
| Unread flags | Read-through set to the end | |

The report (`import/openclaw-<date>/report.md`) counts bots, messages, cards, routines, files, and media on both sides and lists every skipped or unconverted item. Phase 4's exit check is that report with zero unexplained differences. The exact OpenClaw paths and transcript fields are confirmed against the installed version in phase 4; this spec fixes the mapping, not the reader.

Desktop-local state (appearance, pins, hidden bots, layout, notification settings) is keyed by bot id and keeps working because ids do not change.

## 4. Security

- Loopback and a Unix socket only; remote access goes through a tunnel the user runs (§2.10).
- Secrets: API keys and direct sign-in tokens are sealed on the primary or refused; CLI sign-ins stay with the CLIs. Nothing secret is returned by the protocol, written to logs, put in a prompt, typed through a model, or cached on another device.
- Every stored tool result and Worker output line passes the redaction Maru already uses for Worker records.
- Risky actions go through approvals and the audit table (PRODUCT.md §4.3). Full access is an explicit, confirmed choice. Settings that change who can act are approved by the user even in Full access (§2.6).
- Bots call the server with a per-turn token that is valid only for that bot and conversation. Only the orchestrator bot's token reaches the settings commands.
- A joined device can run Workers and read the settings cache. It cannot read secrets or another device's files.
- Tests and fixtures use synthetic bots, hosts, and transcripts only.

## 5. Migration plan

Every phase ends with an app that works for daily use. Until phase 4, existing bots stay on the Gateway. The desktop app connects to both, and the roster shows bots from both; a bot belongs to exactly one. This is the only place two backends coexist, and phase 4 deletes one of them.

| Phase | Scope | Exit criteria | Code deleted |
| --- | --- | --- | --- |
| **0. Skeleton and proofs** | `packages/protocol`, `packages/server` with `maru serve`, `status`, `doctor`, `device pair`; SQLite schema; `hello`, resume by `seq`, `bot.list`; desktop setting to add a Maru Server connection (off by default). Two short proofs: one streamed tool-calling turn on each wire format, and Claude Code as a `cli` account with Maru's tools over MCP | A paired desktop shows "connected" to a Maru Server on another machine through the tunnel; resume after a dropped connection loses no events (test); the storage choice in §2.11 and the sign-in route per provider (§8 Q1) confirmed | None |
| **1. Chat for one bot on Maru's loop** | Ships in this order: (a) the loop, its tools, permissions and approvals, API-key accounts on the `messages` and `responses` formats, the fallback chain with the failed-turn row and Retry; (b) subscription sign-in (ChatGPT direct, Claude through its CLI), the live model list in Settings and the composer; (c) compaction, `history`, skills, media, unread and `notice`, reactions, edit and resend, memory files | A new bot on Maru Server is used for three days for real work. With its first account disabled mid-turn, the reply comes from the second model with a visible line; with every account disabled, the turn shows the error row and Retry works after one is restored. A second device shows the same unread state. The §7 targets hold | Nothing yet for Gateway bots. Bots on Maru Server never touch `chatDisplay.ts` or the notice settle window |
| **2. Workers and agent engines** | `packages/runner` extracted from `D/main/runs/`; server host and ssh devices as locations, `/terminal`; `workers` table, `maru worker`, engines `claude`, `codex`, `cursor`; pins and a device choice by the user or the bot; cloud and CI adapters rewired; bot-to-bot and groups; the `chat-completions` format (`google`, `xai`, `openrouter`, compatible) | A bot starts a Codex Worker on an ssh device the user pinned; a second client watches it, steers it, takes control in a terminal pane, and stops it; a group of three bots works; no file polling | `skills/maru-jobs/scripts/job.mjs`, `launch.mjs`, `reconcile`; file-record and inbox code in `packages/maru-jobs` (`control.ts`, `merge.ts`) |
| **3. Routines and briefings** | `routines` tables, scheduler, cards, `maru routine`, create / edit / delete in the UI; MCP servers; `maru-brief` running on a Maru Server bot; memory cleanup and retention as the daily job | A week of morning briefings and 30-minute alerts from Maru Server with the app closed; a missed run after a restart is handled as specified; quiet runs show a quiet line; a run whose models all fail shows an error card | `memory-cleanup-runner.ts` (desktop timer) |
| **4. Import and switch-over** | `maru import openclaw` with dry run and report; `packages/memory-import` retargeted; move every bot; remove the Gateway connection, "New topic", and topic dividers; rewrite README setup; update the specs listed in ADR 0013 | Import report has zero unexplained differences; three days with the Gateway stopped; `grep -ri openclaw` over `apps/`, `packages/`, `skills/`, `scripts/` finds only the importer | `packages/openclaw-bridge`; `D/main/connection/scope-fallback.ts`; Gateway token handling in `config.ts`; `D/main/approvals/connect.ts`, `reopen.ts`; `D/main/assistant/chatDisplay.ts`, `parse.ts`, `jobs.ts`, `agent-to-agent.ts`, `schedule.ts`, `model-chains.ts`, Gateway paths in `service.ts`, `state.ts`, `memory.ts`, `model-accounts.ts`; `D/main/runs/node-status.ts`; `D/renderer/assistant/sysEvents.ts` marker parsing, `groupPreamble.ts`; `docs/openclaw-compat.md`; the `@openclaw/*` Dependabot group |
| **5. Devices and placement** | `maru serve --join`, the settings cache and offline behaviour, capacity reports, automatic placement, agent detection and `agent.connect` per device, the generic ACP engine adapter, device and agent commands for the orchestrator bot | A bot starts a Worker with no device named and it runs on the device with the most free memory, with the reason shown; a pinned job goes to its pin or says why not; with the network cut, a joined device shows its settings, its Worker keeps running, and its events arrive after reconnect; the orchestrator bot adds a device and connects an agent after one approval each | `D/main/runs/` code that `packages/runner` and the device list replace |

Rollback in any phase: stop using the Maru Server bots. The Gateway and its data are untouched until the owner removes them after phase 4.

## 6. Risks and out of scope

### Risks

| Risk | Mitigation |
| --- | --- |
| Maru now owns an agent loop: tools, context, retries | The loop stays small by rule: six tools, three wire formats, one summary pass, no plugin hooks. A phase review that finds `packages/server` above 20,000 lines without tests stops and cuts. §7 shows where the large systems grew |
| A vendor does not allow its subscription in another program's loop, or changes its sign-in | Direct sign-in only where the vendor publishes it; otherwise the `cli` route through the vendor's own CLI; API keys always work. The owner confirms the terms (§8 Q1) |
| Agent CLIs change flags or output | They are Worker engines only, behind a description per engine; a contract test runs in `maru doctor`, and the supported version range is recorded |
| The loop has no operating-system sandbox | Permission modes, the allowlist, always-ask, and approvals are checked before every call; a sandbox for `shell` is LATER |
| A provider's error is classified wrongly, so a turn retries too long or falls back too early | One `classify` per wire format with a table test from recorded errors; the watchdog bounds every wait; the attempt list makes a wrong decision visible |
| Maru now owns data durability | SQLite in WAL mode, `maru backup`, the OpenClaw directory kept as rollback until the owner deletes it |
| Maru now owns a network-facing server and device registry | Loopback only, device signatures, secrets only on the primary, no scopes to misconfigure, the existing tunnel in front |
| The primary is offline | Other devices keep their cache and their running Workers; nothing else pretends to work. Moving the primary is a documented manual step |
| Two backends during migration become permanent | Phase 4's exit criteria include the deletion list; no feature may be built for both backends after phase 1 |
| Import loses or garbles history | Read-only source, `raw` kept per message, dry run, counted report, repeatable import |
| Scope creep toward a general agent platform | The DROP and LATER rows in §1, §7's "avoid" list, and the list below are the contract; adding one needs a spec change |
| The schedule (PRODUCT.md §9) slips | Phase 1 ships in three steps that each work; the owner decides the order against M2 (§8 Q3) |

### Out of scope

- A feature-for-feature OpenClaw replacement, or compatibility with OpenClaw clients, plugins, templates, or its wire protocol.
- Chat channels and outbound notifiers, including Discord.
- "New topic", topic dividers, and several sessions per bot.
- A plugin or hook system for the loop, a sandbox, computer use, webhooks, dreaming, bot packages: LATER rows in §1.
- Moving a running Worker between devices, offline edits with merge, and automatic change of the primary.
- Multi-user accounts, team permissions, scopes.
- Notes, knowledge, calendar, and the MCP endpoint of PRODUCT.md M3–M4. They will live beside this server but are not designed here.
- Web and iOS clients. The protocol is designed for them; building them stays in M5 and M6.
- App code. This spec and ADR 0013 change documents only.

## 7. Prior art

Four systems were read as shallow clones outside the repository, and three were run. Ideas only: no code was copied, and OpenBot's licence forbids commercial use of its code. Measurements: one 20-core x86 Linux server, isolated home directory, a local fake model that answers at once (so the numbers are the harness alone), median of 5. "Documented" marks a number taken from the project's own docs.

| | opencode | Grok Build | OpenClaw | OpenBot |
| --- | --- | --- | --- | --- |
| Read / run | `anomalyco/opencode` 723e0a9 (v2.3.0), MIT / npm `opencode-ai` 1.19.6 | `xai-org/grok-build` 2bdd1d6, Apache-2.0 / binary 1.0.89 | `openclaw/openclaw` 2b58c8e52, MIT / npm 2026.11.5 | `nightly-labs/openbot` 4a42872, PolyForm Noncommercial / not run (Electron) |
| Shape | Background server (HTTP + one event stream; WebSocket for terminals); TUI, desktop, web are clients. TypeScript on Bun | One Rust binary: TUI, headless `-p`, and an ACP agent over stdio or WebSocket | One Gateway daemon per host (WebSocket RPC), in-process plugins, worker threads, companion apps. TypeScript on Node 24 | Electron app; its "server" is the same app headless; cloud services for accounts and device links |
| Size (no tests) | Core 84k lines, provider layer 38k, 38 direct dependencies in core | About 1.38M lines in 103 crates | `src/` 3.18M + `extensions/` 1.17M lines, 549 core RPC methods (Maru calls 46), 189 extensions, 342 MB installed | About 1.05M lines |
| Agent loop | Own loop; every step reloads from SQLite; prompts wait in a stored inbox | Own loop; tool calls of one step run together | Own loop; queue modes `steer`, `followup`, `collect`, `interrupt` | None: drives vendor runtimes (Codex app-server, Claude Agent SDK, ACP for about ten more) behind one interface |
| Permissions | Ordered allow / ask / deny rules; reply once, always, or reject; scheduled runs deny what would ask | Six modes plus rules; optional OS sandbox; approvals need the ACP mode | Exec approvals bound to the exact command; scopes; optional sandbox backends | Three levels mapped to each runtime's own flags; one registry for all approvals |
| Sessions | SQLite; rolling summary near the window limit; full transcript kept | One append-only JSONL log per session; SQLite only as an index | SQLite per agent; one reply could be stored as several rows (the delivery mirror) | SQLite event log; vendor transcripts stay in each vendor's folder |
| Providers and sign-in | Own protocol layer; ChatGPT and Copilot sign-in built in; Claude subscription only by driving the `claude` CLI with opencode's tools over MCP (a draft spec); credentials unencrypted in SQLite | Any endpoint on three wire formats; xAI sign-in or key; credentials in a plain file | Provider plugins; auth profiles (key, OAuth, token) in SQLite | Each CLI's own login; keys as environment variables, sealed |
| Model fallback | None: retries, then the step fails | None: retries, then an error | Retry the same model, then another credential, then the next model; timed skips; one final failure with Try again | Up to 8 backups, used only if the turn did nothing yet; the switch shows no error |
| Several devices | Clients attach to one server; no workers elsewhere | Remote attach to one agent | Nodes are peripherals; the Gateway host does the work | Clients view one host; pairing needs a cloud account |
| Cold start (measured) | CLI 0.50 s; server ready 0.8 s | CLI 0.04 s | CLI 0.08 s; Gateway ready 7.6–10 s | — |
| Memory (measured) | Server idle 240 MB; one turn 650 MB peak | One turn 133 MB peak | Gateway idle 1.2–1.35 GB; one turn 1.2 GB peak. Documented: 581 MB peak | — |
| One turn, model at 0 ms (measured) | 3.5 s as a fresh process, 2.9 s before the model call; 35 KB request, 10 tools | 0.56 s, 0.39 s before the model call; 45 KB request, 25 tools, 3 model calls | 14.6 s as a fresh embedded process; 56 KB request, 13 tools. Documented with a warm Gateway: 1.9 s | — |
| Stored per short turn (measured) | About 21 KB | About 31 KB | About 62 KB | — |

What Maru Server borrows (ideas, not code):

- **Own the loop, reload each step from the database** (opencode). It is what makes fallback, restart, and retry the same code path. Three of the four own their loop; the one that does not carries a dozen vendor adapters with a pinned version file, a block list, and a six-hourly test.
- **Three wire formats, not a provider framework** (Grok Build's model table). opencode's general provider layer is 38k lines.
- **A vendor CLI can be a model** (opencode's draft for Claude): its tools off, the host's tools over MCP. This is the `cli` account kind, and why phase 0 proves it first.
- **The fallback ladder** (OpenClaw): retry, then the next entry, skip times taken from the provider. **Fall back safely** (OpenBot): never run a tool call again. Unlike OpenBot, Maru shows every switch; unlike OpenClaw, each attempt is stored with the turn.
- **Typed "nothing ran" outcomes and a stored inbox** (OpenBot, opencode), so a send is acknowledged before any model call.
- **Rolling summary with the full transcript kept, plus a tool to read back** (opencode, OpenBot's hand-over packet).
- **Unattended runs deny what would ask** (opencode), as approval expiry for routines.
- **ACP as the common way to drive agent CLIs** (Grok Build, opencode, OpenBot), for the generic Worker engine in phase 5.

What Maru Server avoids:

- A method surface or plugin system far beyond its use: Maru calls 46 of 549 Gateway methods.
- A provider framework, hook system, and background summary passes inside the loop.
- A cloud account, relay, and WebRTC to link one person's devices. A code, a public key, and the user's own tunnel are enough.
- Storing a reply more than once, or re-saving prompts and tool lists every turn.
- Unsealed credentials in a database or a plain file.

Targets for Maru Server, checked at the phase 1 exit on the same kind of run: `maru` CLI start under 100 ms; daemon ready under 1 second; idle memory under 150 MB; under 100 ms from `conversation.send` to the model request in a warm daemon; under 5 KB stored for a short text turn.

Sources (paths inside each clone). opencode: `specs/v2/session.md`, `specs/v2/claude-agent-provider.md`, `packages/core/src/session/runner/`, `packages/core/src/permission.ts`, `packages/ai/src/schema/errors.ts`. Grok Build: `crates/codegen/xai-grok-pager/docs/user-guide/` (11, 14, 15, 17, 22), `crates/codegen/xai-grok-sampler/src/retry.rs`. OpenClaw: `docs/concepts/model-failover.md`, `docs/concepts/agent-loop.md`, `docs/concepts/session.md`, `docs/reference/release-performance-sweep.md`, `src/gateway/methods/core-descriptors.ts`. OpenBot: `docs/architecture/providers.md`, `docs/architecture/structure.md`, `src/backend/agent-client.ts`. "OpenBot" is ambiguous; this is the one Maru's specs 0018 and 0020 already cite. `CopilotKit/OpenBot` (MIT) is a team workspace whose server ships as images, with no model fallback and no device pairing, so it was only skimmed.

## 8. Questions for the owner

Decided on 2026-11-18 and written into the sections above: Maru's own loop is the bot runtime and agent CLIs are Worker engines; subscription and API-key accounts with fallback; every provider in §1 item 60; Discord dropped; "New topic" dropped and old chats merged in time order; reactions kept; edit and resend kept; the data directory is `~/.maru`.

| # | Question | Recommended answer |
| --- | --- | --- |
| 1 | Which subscriptions may Maru's loop sign in to directly, and is driving the vendor's CLI acceptable for the others, for your own personal use? | Direct sign-in only where the vendor publishes a flow for other programs (check ChatGPT in phase 0). Claude through its own CLI. The public README says users are responsible for their own plans, and API keys are the documented alternative. |
| 2 | Which machine is the primary? | The always-on home server. Routines and bots then run with every other device asleep; the Mac joins as a device. |
| 3 | Order: migration against M2, and devices (phase 5) before or after switch-over (phase 4)? | Start phases 0–1 now beside M2 bug fixes, and build nothing new on the Gateway. Keep devices after switch-over: ssh devices already work from phase 2, and the two-backend period ends sooner. |
| 4 | Where does the sealing key for `secrets.enc` come from on the home server? | A systemd credential on Linux and the Keychain on macOS, with `maru unlock` as the fallback; never a plain-text file. |
| 5 | When you pick a model in the composer, should the rest of the bot's chain still stand behind it? | Yes, with the switch always shown. OpenClaw treats a hand-picked model as strict (no fallback); that brings back the silent bot this spec removes. |

## Test plan

This PR is documents only: `npm run check` (markdownlint) and a read for personal data.

Per phase, later:

- **Protocol:** unit tests for validators; an integration test that drops the connection mid-turn and resumes by `seq` with no missing or duplicate message; the settings-parity test (§2.4).
- **Loop and fallback:** a fake provider that fails on command. A table test covers every failure class at every point (before the first byte, mid-text, between tool steps) and asserts the end state, the visible row, and that no tool call ran twice.
- **Provider adapters:** recorded synthetic streams per wire format for unit tests; a contract test against the real provider, opt-in by environment variable, as the Gateway tests are today.
- **Permissions:** a table test of `decide` for every mode, the always-ask list, and the settings commands a bot may not call without approval; an approval that expires.
- **Scheduler:** fake clock; missed-run and timezone cases.
- **Workers and placement:** the existing end-to-end test (`workers.e2e.test.ts`) moved onto the server with a dummy agent CLI; a table test of the decision order in §2.12; a joined device that goes offline and reconnects.
- **Import:** a synthetic OpenClaw state directory fixture; the report's counts; a second run adds nothing.
- **Size and speed:** the §7 targets as a scripted run with a fake model.
