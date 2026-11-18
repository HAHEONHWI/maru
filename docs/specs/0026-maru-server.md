# 0026. Maru Server

- Status: draft (owner decision 2026-11-18; design for review)
- Milestone: cross-cutting (replaces the engine under M1 and M2 features)
- Issue: #323
- Related: ADR [0013](../adr/0013-replace-openclaw-with-maru-server.md), [PRODUCT.md](../PRODUCT.md) §4·§5·§7·§10·§12, [POSITIONING.md](../POSITIONING.md), specs [0002](0002-routines-and-briefings.md)·[0003](0003-approvals-and-safety.md)·[0005](0005-background-runs.md)·[0009](0009-composer-controls.md)·[0013](0013-m2-workspace-shell.md)·[0018](0018-agent-first-conversations.md)·[0019](0019-model-accounts.md)·[0020](0020-memory-and-artifacts.md)·[0021](0021-orchestrated-jobs.md)·[0024](0024-notifications-and-unread.md)·[0025](0025-recommended-ssh-workspaces.md)

## Goal

Maru runs on its own server, **Maru Server**, with a `maru` CLI. OpenClaw is removed. The server is designed around what Maru does today, not ported from OpenClaw feature by feature, so that Maru controls the whole flow from a user message to a reply, a Worker, or a routine card.

Design rules for everything below:

1. **One owner per fact.** A reply, a Worker, a routine, an unread count, or a group exists once, on the server. Clients render; they do not reconstruct.
2. **No model harness in the server.** A turn is run by an agent CLI the user already has. The server starts it, feeds it, and records what it does.
3. **Small and boring.** One process, one SQLite file, plain files for what people edit, tmux for long-running work. Every dependency is justified in §2.11.
4. **Nothing is lost.** Import reads the OpenClaw data read-only and keeps the original lines.

Paths in this spec: `D/` means `apps/desktop/src/`, `B/` means `packages/openclaw-bridge/src/`.

## 1. Inventory: what Maru uses from OpenClaw today

Found by following the code on `main` (2026-11-18). The app calls 46 Gateway methods and subscribes to 9 events. Verdicts: **KEEP** (Maru Server must do it), **DROP** (not needed), **LATER** (not in the migration; listed so it is not forgotten), **QUESTION** (owner decides; see §7).

A KEEP means the user-visible feature stays. It does not mean the mechanism is copied.

### 1.1 Connection, devices, auth

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 1 | WebSocket connect with challenge handshake, reconnect backoff | `B/core.ts`, `B/node.ts`, `D/main/connection/gateway.ts`, `backoff.ts` | The app stays connected and recovers | **KEEP.** Own protocol (§2.4). |
| 2 | Device identity (Ed25519), pairing approval, Gateway-issued device tokens | `B/node.ts`, `D/main/connection/device.ts` | A new device is approved once | **KEEP**, simpler: the server stores public keys only; no bearer token to seal or rotate (§2.9). |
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
| 14 | Tool steps (`agent`, `session.tool` events) | `D/main/assistant/parse.ts`, `state.ts` | "Worked for" trace | **KEEP**, one normalized step shape for every runtime. |
| 15 | Stop (`chat.abort`) | `D/main/assistant/service.ts` | Stop button | **KEEP.** |
| 16 | Edit and resend (`sessions.rewind`) | `D/main/assistant/service.ts` | Edit a sent message | **LATER.** Needs the runtime to fork its session at a message; not every CLI can. Phase 1 ships without edit (§7 Q8). |
| 17 | Per-chat model, effort, permission mode (`sessions.describe`, `sessions.patch`, `sessions.create`, `models.list`) | `D/main/assistant/controls.ts`, `D/shared/session-settings.ts` | Composer controls (spec 0009) | **KEEP.** |
| 18 | Unread flag (`sessions.patch { unread }`) plus counts kept in the desktop main process | `D/main/assistant/service.ts`, `state.ts`, `notices.ts` | Badges, NEW divider, notifications (spec 0024) | **KEEP**, moved to the server so every device agrees. |
| 19 | Reactions (`session.reactions.list` / `set`) | `D/main/assistant/service.ts`, `D/renderer/assistant/reactions.ts` | Emoji on a message | **QUESTION** (§7 Q9). |
| 20 | Many sessions per agent, labels, delete (`sessions.create`, `sessions.patch { label }`, `sessions.delete`) | `D/main/assistant/service.ts` | Hidden old chats; group threads | **DROP** for bots (one conversation each, spec 0018). **KEEP** create / rename / delete for groups. |
| 21 | Delivery mirror, `message` tool replies, silent tokens (`NO_REPLY`, `HEARTBEAT_OK`, …), scheduler and heartbeat markers, CLI-import rows | `D/main/assistant/chatDisplay.ts`, `parse.ts`, `D/shared/sessionPreview.ts`, `D/renderer/assistant/sysEvents.ts` | None; this code hides duplicates and internal rows | **DROP.** One reply is one message. The need behind the `message` tool (progress notes, files) is `maru send` (§2.6). |
| 22 | Provenance on transcript rows (inter-session, cron, exec completion) | `D/main/assistant/parse.ts`, `D/renderer/assistant/sysEvents.ts` | System event rows (spec 0018) | **KEEP** as typed `event` messages written by the server; no text parsing. |
| 23 | Topic dividers | `D/renderer/assistant/store.ts` (renderer state only) | "New topic" | **KEEP**, as a stored message that also starts a fresh runtime session (§2.3). |
| 24 | Context compaction | inside OpenClaw | Long conversations keep working | **DROP** from the server. Each CLI compacts its own session. |

### 1.3 Bots, files, memory

| # | OpenClaw capability | Used in | User-visible feature | Verdict and reason |
| --- | --- | --- | --- | --- |
| 25 | Agents CRUD (`agents.list` / `create` / `delete`) | `D/main/assistant/service.ts` | Roster, New bot, Delete bot | **KEEP.** |
| 26 | Bootstrap files written on create (`IDENTITY.md`, `AGENTS.md` through `agents.files.set`) | `D/main/assistant/service.ts` | A new bot's name and instructions | **KEEP** as `bot.json` plus one instructions file (§3). |
| 27 | Workspace file access (`agents.files.*` allowlist, read-only `agents.workspace.*`, `sessions.files.*` compare-and-swap) | `D/main/assistant/memory.ts`, `jobs.ts` | Memory editor, bot info work files | **KEEP** as plain list / read / write / delete inside the bot folder. Closes spec 0020 gaps 1–3. |
| 28 | Memory files (`USER.md`, `MEMORY.md`, dated journals) and the desktop cleanup timer | `D/main/assistant/memory.ts`, `memory-cleanup-runner.ts`, `D/shared/memory*.ts` | Settings → Memory (spec 0020) | **KEEP.** Layout becomes spec 0020's target layout; cleanup becomes a server job that runs with the app closed. |
| 29 | Bootstrap injection and its truncation | inside OpenClaw | The bot knows the profile and its facts | **KEEP.** The server builds the prompt with spec 0020's budget (§2.2). |
| 30 | Dreaming (journals summarized into facts) | not wired (`dreamingReady` is never set) | none | **LATER**, as an ordinary routine if wanted. |
| 31 | Shared tools and skills lists (`tools.catalog`, `skills.status`) | `D/main/assistant/account-capabilities.ts` | Settings → Account | **KEEP** the skills list. **DROP** the tool catalog; show configured MCP servers instead. |
| 32 | Agent Skills loading (`SKILL.md`) | `skills/maru-brief`, `skills/maru-mail-send`, `skills/maru-jobs` | Bots use shipped skills | **KEEP.** Skills are plain folders the CLIs load natively (§2.2). |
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
| 41 | `node.list` for the node status row and ssh suggestions | `D/main/runs/node-status.ts`, `candidates.ts` | "This Mac is paired", suggested hosts | **DROP.** The server host is the one suggestion. |
| 42 | Nodes (agents acting on another machine through the OpenClaw node app) | none in Maru code | Bot runs a command on the Mac | **LATER.** A Worker on an ssh location covers the two-node MVP. |
| 43 | Computer and browser tools, bot computer pane sources | `D/renderer/assistant/BotComputer.tsx` | Bot computer (spec 0018 phase 4) | **LATER.** The pane keeps working for Workers; tool sources return when a runtime offers them. |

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
| 56 | Model catalog (`models.list`) | `D/main/assistant/controls.ts` | Model and effort pickers | **KEEP**, reported by each runtime adapter. |
| 57 | Subscription login through the Gateway (`models.authLogin`, `wizard.next`, `wizard.cancel`) | `D/main/assistant/model-accounts.ts` | Sign in to a subscription | **DROP** the wizard. Sign-in is the CLI's own login, run in a terminal on the server host (§2.2). |
| 58 | API keys and compatible base URLs (`models.authSetApiKey`, `models.authLogout`, `config.patch`) | `D/main/assistant/model-accounts.ts` | Add, rotate, remove a key | **KEEP**, in a sealed store (§2.2). |
| 59 | Status, test, refresh (`models.authStatus`, `models.probe`, `models.authRefresh`) | `D/main/assistant/model-accounts.ts` | Account health, Test | **KEEP** as list and test. Refresh is not needed. |
| 60 | Provider list (`anthropic`, `openai`, `google`, `xai`, `openrouter`, `openai-compatible`) | `D/shared/model-accounts.ts` | Providers in Add account | **QUESTION** (§7 Q2). |
| 61 | Generic config RPC (`config.get`, `config.patch`) | `D/main/assistant/agent-to-agent.ts`, `model-accounts.ts` | none directly | **DROP.** Settings are typed methods. |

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
| 67 | Chat channels (Discord for notifications and approvals) | PRODUCT.md §3, spec 0003 (no code) | Approve from Discord | **QUESTION** (§7 Q5). |
| 68 | Google and iCloud through host CLIs and scripts | `skills/maru-brief`, `skills/maru-mail-send` | Briefings, mail | **KEEP**, unchanged. They never went through the Gateway. |
| 69 | MCP servers whose sign-in the Gateway holds (flow, Figma) | `skills/maru-brief/SKILL.md` | flow tasks in the briefing | **KEEP** through the runtime's own MCP configuration; sign in once more after the switch. |
| 70 | Plugins, the planned Maru OpenClaw plugin | PRODUCT.md §5 (never built) | none | **DROP.** |
| 71 | Tool output secret scrubbing | spec 0003 (OpenClaw feature) | Secrets do not reach transcripts | **KEEP**, as the redaction Maru already applies to Worker output, run on every stored tool result. |
| 72 | Install and update of the server (`openclaw update`) | README, PRODUCT.md §7 | Set up the home server | **KEEP** as `maru` install. Self-update is **LATER**. |

**Counts:** 72 items. KEEP 47 · DROP 15 · LATER 7 · QUESTION 3. (Items with a split verdict count under the first verdict named.)

What the DROP rows remove from the desktop app, measured on `main`: `chatDisplay.ts` (551 lines) and `parse.ts` (861), `scope-fallback.ts`, `agent-to-agent.ts`, the wizard half of `model-accounts.ts`, `jobs.ts` (480), `approvals/connect.ts` and `reopen.ts`, `runs/node-status.ts`, and `packages/openclaw-bridge` (about 1,170 lines without tests).

## 2. Architecture

```text
 Desktop / Web / iOS                      maru CLI (person or bot)
        │  WebSocket + HTTP                      │  Unix socket
        ▼                                        ▼
 ┌──────────────────────── maru serve (one process) ────────────────────────┐
 │ protocol │ conversations │ runtimes │ workers │ routines │ approvals     │
 │          │ unread/notice │ adapters │ runner  │ scheduler│ + permissions │
 │                     SQLite (maru.db)   ·   files (bots/, media/, runs/)   │
 └───────────────┬─────────────────────────────┬────────────────────────────┘
                 │ child process per turn      │ tmux (local or over ssh)
                 ▼                             ▼
        claude / codex / cursor-agent     Workers and terminals
```

### 2.1 Process model

- **One daemon:** `maru serve`. A user-level service (systemd user unit or launchd agent) written by `maru service install`. It runs as the user, never as root.
- **One CLI:** `maru`. The same binary. Every subcommand except `serve` is a client of the daemon over a Unix socket in the data directory (mode 0600). File permissions are the authentication on the same machine.
- **Two listeners:** the Unix socket (CLI, bot tools) and `127.0.0.1:<port>` (clients; HTTP and WebSocket upgrade on one port). The server never binds a public address by itself (§2.10).
- **Children:** one agent CLI process per running turn, and tmux for Workers and terminals. No worker pool, no queue service, no second daemon.
- **Restart safety:** a turn that was running when the server stopped is marked `interrupted` and shown as such. Workers live in tmux, so they survive; the server reattaches by tmux target on start.

`maru` commands (a person and a bot use the same ones):

| Command | Does |
| --- | --- |
| `maru serve`, `maru status`, `maru doctor`, `maru service install` | Run and check the daemon |
| `maru bot ls / add / rm`, `maru bot message <bot> <text>` | Bots; bot-to-bot message |
| `maru send [--file <path>] [--progress \| --quiet] <text>` | A bot posts a message or file into its current conversation |
| `maru worker start / update / finish / inbox / ls / steer / stop` | Workers |
| `maru routine ls / add / edit / rm / run` | Routines |
| `maru device pair / ls / revoke` | Devices |
| `maru account ls / add-key / rm / test` | API keys; subscription status |
| `maru import openclaw [--from <dir>] [--dry-run]`, `maru backup <file>` | Import and backup |

### 2.2 How bots run

**Runtime adapter.** One small interface per agent CLI:

```ts
interface Runtime {
  id: 'claude' | 'codex' | 'cursor'
  models(): ModelInfo[]                    // ids, effort levels
  status(): Promise<AuthStatus>            // signed in? which account label?
  run(turn: TurnInput): AsyncIterable<RuntimeEvent>   // text delta, step start/end, permission request, done
  answer(requestId: string, decision: Decision): void
  interrupt(): void
}
```

`TurnInput` holds the bot folder (working directory), the runtime session id to resume or none, the user text and file paths, the model, the effort, the permission mode, and the composed instructions. `RuntimeEvent` is the only shape the rest of the server sees, so no other module knows which CLI ran.

- **`claude` first (phase 1).** Print mode with streamed JSON in and out, a session id chosen by the server, permission prompts answered by the host over the same stream. The adapter is the only place that names flags.
- **`codex` and `cursor` after.** Same interface. A CLI that cannot ask per tool supports only the modes it can enforce; the others are hidden for bots on that runtime, in the way unsupported Worker controls are hidden today.
- **API models** use the same CLIs with a key from the sealed store placed in the child's environment for that turn. The server does not implement its own tool loop. A native API runtime is LATER and only for a provider no CLI reaches (§7 Q2).
- **A process per turn.** The adapter starts the CLI for a turn and resumes the CLI's own session by id. Nothing long-lived to babysit. Keeping a process warm is an optimization for later.

**Instructions.** For each turn the server composes, in order: the bot's instructions file, the shared profile, the bot's facts, and a short fixed section that describes the `maru` commands. It applies spec 0020's budget (about 20,000 characters; profile and facts soft caps) and tells the user when something was cut. The files stay the source of truth; nothing is copied into a database.

**Skills.** Account-wide skills live in `skills/` in the data directory as standard `SKILL.md` folders. The server links that folder into each bot folder where the runtime looks for skills. The shipped skills move there unchanged, plus one new skill, `maru`, that teaches a bot the commands in §2.1.

**Bot tools are the `maru` CLI.** A bot posts progress, sends a file, starts a Worker, adds a routine, or messages another bot by running `maru …` in its shell tool. The server injects a per-turn token in the child's environment so it knows which bot and conversation is calling. This works the same in every runtime, needs no extra protocol, and matches Maru's position (CLI-like bots). The permission policy always allows the `maru` commands that only touch the bot's own conversation and Workers.

**Model and subscription auth.**

| Kind | Where the secret lives | What Maru Server does |
| --- | --- | --- |
| Subscription (Claude, ChatGPT, Cursor) | In that CLI's own credential store on the server host | Reads status through the adapter. "Sign in" opens a terminal pane on the server host running the CLI's login command. The server never sees the credential. |
| API key | `secrets.enc` in the data directory: AES-256-GCM, with the key from, in order, a systemd credential, the macOS Keychain, or a passphrase given to `maru unlock` | Decrypts in memory, passes the key only to the child process of a turn that needs it, never returns it over the protocol, never logs it. |
| No key source available | — | The server refuses to save API keys and says why. No plain-text fallback (same rule as ADR 0006). Subscriptions still work. |

### 2.3 Conversations, messages, Workers

- **One conversation per bot.** Kinds: `main` (one per bot), `briefing` (one per bot; routine cards only), `group` (owned by the coordinator bot), `worker` (one per Worker that has its own transcript).
- **Messages are rows** with a per-conversation sequence number. Kinds: `user`, `assistant`, `step` (one tool call with status and a short result), `event` (typed system event: routine created, bot-to-bot message, Worker started, topic divider, turn interrupted), `card` (a routine result).
- **A turn** is one runtime run. It has a start, steps, zero or more assistant messages, and an end (`done`, `error`, `stopped`, `interrupted`). The server knows turn boundaries exactly, so unread counts and notifications need no settle window.
- **A topic divider** is an `event` message. The next turn starts a fresh runtime session, so old context stops costing tokens; continuity comes from the bot's files. (§7 Q7)
- **Workers are first-class rows**, not files and not sessions. A Worker has an owner bot, the conversation that started it, a kind, a status, a location, an optional tmux target, an optional transcript conversation, and capabilities. Kinds and statuses stay as in spec 0021, minus `subagent` and `cron`: a delegated agent is `local-agent` wherever it runs, and routine runs are shown from the routines table.
  - The server starts a local-agent Worker itself: it creates the run folder (spec 0005 format), opens the tmux window at the chosen location, starts the CLI, and watches it. Steer writes to the agent's input; stop and take control are the existing tmux paths.
  - External writers (cloud and CI adapters) call `maru worker start / update / finish`. Steer and stop requests for them are delivered when the adapter asks (`maru worker inbox`), so adapters keep no file protocol.
  - A status change is an event to clients and, when the Worker ends, a turn for the owner bot.

### 2.4 Client protocol

One WebSocket per client, JSON text frames, plus plain HTTP for bytes.

```text
→ { "id": 7, "method": "conversation.send", "params": { … } }
← { "id": 7, "ok": true, "result": { … } }     or   { "id": 7, "ok": false, "error": { "code": "…", "message": "…" } }
← { "event": "message", "seq": 4182, "data": { … } }
```

- **Resume instead of backfill.** Every event has a server-wide `seq`. A client connects with the last `seq` it applied and receives everything after it, or a `reset` when that is too old. The client keeps no de-duplication logic.
- **Streaming.** `message.delta` events carry text for a message id that a later `message` event completes. A delta is never stored; a reconnecting client gets the text so far in the `turn` snapshot.
- **Version.** One integer, checked at connect. No capability negotiation.

| Area | Methods | Events |
| --- | --- | --- |
| Connect | `hello` (protocol version, device signature, last `seq`) | `reset` |
| Bots | `bot.list / create / update / delete`, `bot.files.list / read / write / delete` | `bot` |
| Conversations | `conversation.read` (page by `seq`), `conversation.send`, `conversation.stop`, `conversation.settings` (model, effort, permission), `conversation.markRead`, `group.create / update / delete` | `message`, `message.delta`, `turn`, `read` |
| Workers | `worker.list / steer / stop / dismiss` | `worker` |
| Routines | `routine.list / create / update / delete / run` | `routine`, `routine.run` |
| Approvals | `approval.list / resolve` | `approval` |
| Accounts | `runtime.list` (models, status), `account.list / addKey / remove / test`, `skill.list` | `account` |
| Terminals | `location.list`, `run.list / start / stop`, `terminal.open` (returns a ticket) | `run` |
| Devices | `device.list / revoke` | `device` |
| Notices | — | `notice` (reply finished, Worker finished or failed, needs input, approval needed) |

HTTP routes: `GET /healthz`; `POST /pair` (one-time code + public key); `PUT /media` and `GET /media/<id>`; `GET /terminal/<ticket>` (WebSocket, binary frames, one per attached terminal so terminal bytes never share the control connection).

Notifications stay a client decision (focus, mute, sound; spec 0024). The server sends one `notice` per finished turn; the client decides whether to show it.

### 2.5 Routines and briefings

- A routine is a row: bot, name, prompt, schedule, enabled, last and next run.
- **Schedules are structured**, matching what the UI edits: `weekly { days, times, tz }`, `every { minutes }`, `once { at }`. No cron parser.
- **Scheduler:** one timer in the daemon, set to the next due time. On start it runs a routine once if its time passed while the server was down and it is less than an hour late; otherwise it records `skipped`.
- **A run** is a turn with a fresh runtime session in the bot's `briefing` conversation. Its final text becomes one `card`. A run with nothing to say ends with `maru send --quiet` and produces a quiet line; there are no magic reply tokens.
- **Create, edit, delete** from the UI and from the bot (`maru routine …`). Each change writes an `event` into the bot's main conversation.
- Server housekeeping (memory cleanup, Worker retention, media garbage collection) is one internal daily job, not routines.

### 2.6 Tool execution and permissions

The agent CLI executes its own tools. The server decides what it may do. Every permission request from a runtime goes through one function:

```ts
decide(mode, request /* tool, paths, command */, bot) → 'allow' | 'deny' | 'ask'
```

| Mode (label) | Reads | Writes | Commands |
| --- | --- | --- | --- |
| Default | The bot's configured mode, one of the four below | | |
| `read-only` (Read only) | allow | deny | deny |
| `guarded` (Ask first) | allow | allow inside the bot folder and the run's working folder | allow if on the bot's allowlist, else `ask` |
| `workspace` (Auto review) | allow | as `guarded` | the runtime's reviewer decides; what it escalates becomes `ask` |
| `full` (Full access) | allow | allow | allow; pending approvals are cancelled (spec 0009) |

- Initial mapping for the `claude` adapter: `plan`, `acceptEdits`, `auto`, `bypassPermissions`, with prompts answered by the host. The adapter contract test pins it.
- An **always-ask list** (mail send, publish, delete outside the bot folder) wins over every mode except Full access. This is where spec 0003's risk table lives.
- **`ask` creates an approval:** bot, conversation, tool, a readable summary, the exact command or arguments, expiry. It goes to every connected client. `approval.resolve` takes `allow-once` or `deny`. The decision, who made it, and expiry go to the audit table (metadata only).
- Full access needs the same confirmation as today. There are no scopes; any paired device may choose it.

### 2.7 Workspace, terminal, tmux, ssh

- The run and terminal code in `D/main/runs/` (tmux targets, run folders, discovery script, ssh options, attach) moves into a shared package, `packages/runner`, with no Electron imports. The desktop main process and the server both use it.
- **Locations.** The server offers its own host and the ssh hosts configured on the server. The desktop app still offers "this computer" from its own process, because the server may be elsewhere. A client lists both sets in one list.
- **Terminal attach through the server:** `terminal.open` returns a short-lived ticket; the client opens `/terminal/<ticket>`; the server runs the same read-only or control tmux attach the desktop runs today, in a pty. Web and iOS get remote terminals with no new design.
- ssh stays the system `ssh` client with `BatchMode`, a control socket, and no stored keys or passwords (ADR 0007). The server never accepts a host key for the user.

### 2.8 Media

- A file is stored once by content hash under `media/` with a row (name, type, size, conversation). Messages reference media ids.
- Upload: `PUT /media` (streamed, 100 MB limit to fit the tunnel limit in PRODUCT.md §5.1), then `conversation.send` with the ids. Download: `GET /media/<id>` with the device signature header or a short-lived signed query for image tags.
- A bot sends a file with `maru send --file <path>`; the server copies it in. Unreferenced media is removed by the daily job after a grace period.

### 2.9 Devices and multi-device auth

- Each client has an Ed25519 key pair (the desktop app keeps its sealed identity from ADR 0006).
- **Pair:** `maru device pair` on the server prints a one-time code that expires in ten minutes. The client sends the code and its public key to `/pair`. The server stores the public key and a name.
- **Connect:** the server sends a nonce; the client signs it. The server stores no shared secret, so a leaked database cannot be replayed as a login.
- **Revoke:** `maru device revoke <id>` or from any paired device. A revoked device is disconnected at once.
- All devices are the owner. Read state, approvals, and settings are shared.

### 2.10 Remote access

The server listens on loopback only. PRODUCT.md §5.1 stays as decided, with the server in place of the Gateway:

- **Cloudflare Tunnel + Access** for app traffic. Clients keep sending the Access service-token headers they send today. The device signature is the second lock.
- **Tailscale** for administration, and as a simple alternative for app traffic (`tailscale serve` to the loopback port).
- The server keeps the connection alive with a ping every 25 seconds and keeps streaming responses moving, as §5.1 requires. Verifying the Access JWT on the server is LATER; the signature check already rejects unknown devices.

### 2.11 Dependencies

| Dependency | Why | Why not something else |
| --- | --- | --- |
| Node.js 24 | Already required by the repo; one language for server, CLI, desktop, shared types | A second language would split the protocol types and the runner code |
| SQLite through `node:sqlite` | One file, transactions, ordered event log, full-text search later; built into Node | Postgres is a second service to run; JSONL files cannot answer "what changed since `seq`" cheaply. If `node:sqlite` is not stable enough on the pinned Node, `better-sqlite3` is the fallback (decide in phase 0) |
| `ws` | Node has no built-in WebSocket server | Small, widely used; a framework would bring routing Maru does not need |
| `node-pty` | Terminal attach needs a pty | Already a desktop dependency |
| tmux, ssh (system tools) | Long-running work that survives the server; remote hosts | Already required (spec 0022) |
| Agent CLIs (`claude`, `codex`, `cursor-agent`) | They are the runtimes | Installed and signed in by the user; never bundled |

Not used: a web framework, an ORM, a job queue, a cron library, a message broker, a plugin system, containers.

Code layout: `packages/protocol` (types and validators shared by server and clients), `packages/runner`, `packages/server` (the daemon and CLI), and `packages/maru-jobs` reduced to the Worker types.

## 3. Data model and import

### 3.1 On-disk layout

```text
<data dir>/                  # default ~/.maru, override MARU_HOME
  config.json                # non-secret settings, human-readable
  maru.db                    # SQLite, WAL mode
  secrets.enc                # sealed API keys (absent when no key source exists)
  server.sock                # CLI and bot tools
  profile.md                 # shared user profile (was USER.md)
  skills/<name>/SKILL.md     # account-wide skills
  bots/<bot id>/
    bot.json                 # name, title, runtime, model, effort, permission mode, allowlist
    instructions.md          # was AGENTS.md + SOUL.md + IDENTITY.md
    memory/facts.md          # was MEMORY.md
    memory/episodic/YYYY-MM-DD.md
    memory/sites/  work/  artifacts/  shared/     # spec 0020
  media/<aa>/<sha256>
  runs/<run id>/             # spec 0005 run folders (already the Worker default)
  logs/
  import/openclaw-<date>/    # import report and anything that was not mapped
```

People and bots edit the Markdown files directly; the server reads them at the start of each turn. Everything else is in the database.

### 3.2 Tables

| Table | Key columns |
| --- | --- |
| `bots` | id, name, created, archived (settings live in `bot.json`) |
| `conversations` | id, bot, kind (`main` / `briefing` / `group` / `worker`), title, runtime session id, model, effort, permission mode, read-through `seq`, unread count |
| `group_members` | conversation, bot, role |
| `messages` | conversation, `seq`, kind, author bot, text, data (JSON), turn, created, `raw` (original imported line, else null) |
| `turns` | id, conversation, status, started, ended, runtime, error |
| `media` | id (hash), name, type, size, conversation, created |
| `workers` | id, bot, started-by conversation, kind, status, title, progress, location, tmux target, transcript conversation, capabilities, links, started, updated |
| `routines`, `routine_runs` | id, bot, name, prompt, schedule (JSON), enabled, next run; run status, card message, started, ended |
| `approvals` | id, bot, conversation, tool, summary, detail, status, expires, decided by, decided at |
| `devices` | id, name, public key, paired, last seen, revoked |
| `events` | `seq`, type, ref (the outbound log that resume reads; trimmed after 30 days) |
| `audit` | time, actor (device or bot), action, target (metadata only) |

Backup is `maru backup <file>`: a consistent SQLite copy plus the data directory without `secrets.enc`, `server.sock`, and `logs/`.

### 3.3 Import from OpenClaw

`maru import openclaw` runs on the server host and reads the OpenClaw state directory **read-only**. It never changes or deletes it; that directory is the rollback. `--dry-run` prints the report without writing. The import can run again: every imported row carries its source id, so a second run adds only what is new.

| OpenClaw data | Becomes | Notes |
| --- | --- | --- |
| Agents (id, name, identity) | `bots` rows and `bots/<id>/bot.json`, same ids | Runtime defaults to `claude`; the report lists each bot's old model |
| `AGENTS.md`, `SOUL.md`, `IDENTITY.md` | `instructions.md`, concatenated under headings | Originals copied to `import/` |
| `USER.md` | `profile.md` | If agents hold different copies, the default bot's wins and the others go to `import/` for a manual merge |
| `MEMORY.md`, `memory/YYYY-MM-DD*.md` | `memory/facts.md`, `memory/episodic/` | Byte-for-byte |
| Other workspace files (`work/`, `artifacts/`, …) | Same relative paths in the bot folder | `work/jobs/*.json` become finished `workers` rows |
| Main session transcript | The bot's `main` conversation | Roles and tool calls mapped; mirror rows, silent tokens, and scheduler prompts are skipped as messages but kept in `raw` |
| Older Maru chats (`agent:<id>:maru-…`) | Prepended to `main` in time order with a topic divider each | §7 Q6 |
| Briefing and cron run sessions | `card` messages in the `briefing` conversation | |
| Group sessions | `group` conversations | Member lists come from the desktop app's local group store, sent once at switch-over |
| Subagent sessions | Finished Workers with a transcript conversation | |
| Cron jobs | `routines` | Expressions the structured schedule can hold are converted; the rest are imported disabled with the original expression in the report |
| Session media | `media/` | Referenced files only |
| Model credentials | **Not imported** | Secrets are never copied. The report lists the accounts to sign in to again |
| Unread flags, reactions | Read-through set to the end; reactions per §7 Q9 | |

The report (`import/openclaw-<date>/report.md`) counts bots, messages, cards, routines, files, and media on both sides and lists every skipped or unconverted item. Phase 4's exit check is that report with zero unexplained differences. The exact OpenClaw paths and transcript fields are confirmed against the installed version in phase 4; this spec fixes the mapping, not the reader.

Desktop-local state (appearance, pins, hidden bots, layout, notification settings) is keyed by bot id and keeps working because ids do not change.

## 4. Security

- Loopback and a Unix socket only; remote access goes through a tunnel the user runs (§2.10).
- Secrets: subscription credentials stay with the CLIs; API keys are sealed or refused; nothing secret is returned by the protocol, written to logs, or put in a prompt.
- Every stored tool result and Worker output line passes the redaction Maru already uses for Worker records.
- Risky actions go through approvals and the audit table (PRODUCT.md §4.3). Full access is an explicit, confirmed choice.
- Bots call the server with a per-turn token that is valid only for that bot and conversation, and only for the bot commands in §2.1.
- Tests and fixtures use synthetic bots, hosts, and transcripts only.

## 5. Migration plan

Every phase ends with an app that works for daily use. Until phase 4, existing bots stay on the Gateway. The desktop app connects to both, and the roster shows bots from both; a bot belongs to exactly one. This is the only place two backends coexist, and phase 4 deletes one of them.

| Phase | Scope | Exit criteria | Code deleted |
| --- | --- | --- | --- |
| **0. Skeleton** | `packages/protocol`, `packages/server` with `maru serve`, `status`, `doctor`, `device pair`; SQLite schema; `hello`, resume by `seq`, `bot.list`; desktop setting to add a Maru Server connection (off by default) | A paired desktop shows "connected" to a Maru Server on another machine through the tunnel; resume after a dropped connection loses no events (test); the storage choice in §2.11 confirmed | None |
| **1. Chat for one bot** | `claude` adapter; `bot.create`; `conversation.*`; streaming, steps, stop; model, effort, the five permission modes; approvals; media; unread and `notice` on the server; instructions and memory files; skills folder | A new bot on Maru Server is used for three days for real work: replies stream, a command is approved from the app, a file goes both ways, Settings → Memory edits and deletes files, a second device shows the same unread state | Nothing yet for Gateway bots. Bots on Maru Server never touch `chatDisplay.ts` or the notice settle window |
| **2. Workers and runners** | `packages/runner` extracted from `D/main/runs/`; server location and `/terminal`; `workers` table, `maru worker`, server-started local-agent Workers; adapters rewired; bot-to-bot and groups on the server; `codex` and `cursor` adapters | A bot starts a Claude Code Worker on the server host; a second device watches it, steers it, takes control in a terminal pane, and stops it; a group of three bots works; no file polling | `skills/maru-jobs/scripts/job.mjs`, `launch.mjs`, `reconcile`; file-record and inbox code in `packages/maru-jobs` (`control.ts`, `merge.ts`) |
| **3. Routines and briefings** | `routines` tables, scheduler, cards, `maru routine`, create / edit / delete in the UI; `maru-brief` running on a Maru Server bot; memory cleanup and retention as the daily job | A week of morning briefings and 30-minute alerts from Maru Server with the app closed; a missed run after a restart is handled as specified; quiet runs show a quiet line | `memory-cleanup-runner.ts` (desktop timer) |
| **4. Import and switch-over** | `maru import openclaw` with dry run and report; `packages/memory-import` retargeted; move every bot; remove the Gateway connection; rewrite README setup; update the specs listed in ADR 0013 | Import report has zero unexplained differences; three days with the Gateway stopped; `grep -ri openclaw` over `apps/`, `packages/`, `skills/`, `scripts/` finds only the importer | `packages/openclaw-bridge`; `D/main/connection/scope-fallback.ts`; Gateway token handling in `config.ts`; `D/main/approvals/connect.ts`, `reopen.ts`; `D/main/assistant/chatDisplay.ts`, `parse.ts`, `jobs.ts`, `agent-to-agent.ts`, `schedule.ts`, Gateway paths in `service.ts`, `state.ts`, `memory.ts`, `model-accounts.ts`; `D/main/runs/node-status.ts`; `D/renderer/assistant/sysEvents.ts` marker parsing, `groupPreamble.ts`; `docs/openclaw-compat.md`; the `@openclaw/*` Dependabot group |

Rollback in any phase: stop using the Maru Server bots. The Gateway and its data are untouched until the owner removes them after phase 4.

## 6. Risks and out of scope

### Risks

| Risk | Mitigation |
| --- | --- |
| Agent CLIs change flags or stream formats | One adapter per CLI; a contract test runs against the installed CLI in `maru doctor` and in CI where the CLI exists; the supported CLI version range is recorded |
| A CLI vendor restricts driving a subscription CLI from another program | Use only documented non-interactive modes; API keys with the same CLI are the fallback; the owner confirms the terms (§7 Q1) |
| A CLI cannot enforce a permission mode | The mode is hidden for that runtime rather than approximated |
| Maru now owns data durability | SQLite in WAL mode, `maru backup`, the OpenClaw directory kept as rollback until the owner deletes it |
| Maru now owns a network-facing server | Loopback only, device signatures, no scopes to misconfigure, small protocol, the existing tunnel in front |
| Two backends during migration become permanent | Phase 4's exit criteria include the deletion list; no feature may be built for both backends after phase 1 |
| Import loses or garbles history | Read-only source, `raw` kept per message, dry run, counted report, repeatable import |
| Scope creep toward a general agent platform | The DROP and LATER rows in §1 and the list below are the contract; adding one needs a spec change |
| The schedule (PRODUCT.md §9) slips | Phases 0–1 are small; the owner decides the order against M2 (§7 Q10) |

### Out of scope

- A feature-for-feature OpenClaw replacement, or compatibility with OpenClaw clients, plugins, templates, or its wire protocol.
- A model harness (own tool loop, own compaction, own sandbox) inside the server.
- Chat channels (Discord, Telegram, and so on), nodes, computer use, webhooks, dreaming, bot packages: LATER or QUESTION rows in §1.
- Multi-user accounts, team permissions, scopes.
- Notes, knowledge, calendar, and the MCP endpoint of PRODUCT.md M3–M4. They will live beside this server but are not designed here.
- Web and iOS clients. The protocol is designed for them; building them stays in M5 and M6.
- App code. This spec and ADR 0013 change documents only.

## 7. Questions for the owner

| # | Question | Recommended answer |
| --- | --- | --- |
| 1 | Is driving the subscription CLIs (Claude Code, Codex, Cursor) from Maru Server acceptable under each plan's terms for your own personal use? | Yes for personal, single-user use through the CLIs' documented non-interactive modes; the public README says users are responsible for their own plans, and API keys are the documented alternative. |
| 2 | Which providers must work at switch-over: only what the three CLIs reach, or also `google`, `xai`, `openrouter` directly? | Only what the CLIs reach (subscriptions, plus API keys and compatible base URLs those CLIs accept). A native API runtime waits until a bot needs a model no CLI can use. |
| 3 | Where does the API-key sealing key come from on the home server? | A systemd credential on Linux and the Keychain on macOS, with `maru unlock` as the fallback; never a plain-text file. |
| 4 | Is `~/.maru` the data directory, shared with today's Worker runs folder? | Yes. One directory to back up; `MARU_HOME` overrides it. |
| 5 | Discord (PRODUCT.md §3: notifications and approvals) has no code today. Keep it? | Drop it from the migration. Later, add an outbound-only notifier (a webhook with a link back to Maru) rather than a chat channel. |
| 6 | Old hidden chats (`agent:<id>:maru-…`): merge into the bot's conversation or keep apart? | Merge in time order, each under a topic divider, so "one conversation per bot" is true for history too. |
| 7 | Should "New topic" start a fresh runtime session (the bot keeps only its files as memory of earlier topics)? | Yes. It is the cheap, predictable way to bound context, and it gives the divider a real meaning. |
| 8 | Is it acceptable to ship phase 1 without edit-and-resend? | Yes. Bring it back when the `claude` adapter can fork a session at a message; hide it on runtimes that cannot. |
| 9 | Reactions: keep them? | Keep as a small column on the message only if the bot should see them as feedback; otherwise drop. Recommended: drop for now, do not import. |
| 10 | Order against M2: migrate first, or finish M2 on the Gateway and migrate after? | Start phases 0–1 now, in parallel with M2 bug fixes, and build no new Gateway-dependent feature. Each such feature would be built twice. |

## Test plan

This PR is documents only: `npm run check` (markdownlint) and a read for personal data.

Per phase, later:

- **Protocol:** unit tests for validators; an integration test that drops the connection mid-turn and resumes by `seq` with no missing or duplicate message.
- **Adapters:** a fake CLI that replays recorded streams (synthetic) for unit tests; a contract test against the real CLI, opt-in by environment variable, as the Gateway tests are today.
- **Permissions:** a table test of `decide` for every mode and the always-ask list; an approval that expires.
- **Scheduler:** fake clock; missed-run and timezone cases.
- **Workers:** the existing end-to-end test (`workers.e2e.test.ts`) moved onto the server with a dummy agent CLI.
- **Import:** a synthetic OpenClaw state directory fixture; the report's counts; a second run adds nothing.
