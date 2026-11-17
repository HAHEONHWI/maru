# 0021. Workers (device-independent live work)

- Status: draft
- Milestone: M2 (Desktop workspace)
- Issue: #232
- Related: [PRODUCT.md](../PRODUCT.md) §4.9, [DESIGN.md](../../DESIGN.md), specs [0005](0005-background-runs.md)·[0013](0013-m2-workspace-shell.md)·[0018](0018-agent-first-conversations.md)·[0020 memory/artifacts on #214](https://github.com/chaeyn/maru/pull/214), OpenClaw docs (exec / process, subagents, agents.files, automations)

## Decisions

Owner request for #232 (2026-11-17), updated the same day: call them **Workers**. Maru stays generic and open source; no personal hosts, paths, or tokens in records, fixtures, or docs.

| # | Topic | Decision |
| --- | --- | --- |
| a | Truth | One worker record format per bot, stored in that bot's Gateway workspace at `work/jobs/<id>.json` (stable on-disk path). Every Maru client reads the same set. |
| b | Writers | Bundled skill + dependency-free CLI (`skills/maru-jobs`, `maru-job start\|update\|finish\|list`) plus optional launcher / cloud / CI adapters. Present as Workers in docs/UI; CLI package name stays `maru-jobs`. |
| c | Native merge | Gateway process/exec sessions, subagents, and cron runs are merged from their own RPCs and never duplicated when a written record claims them via `nativeRef`. |
| d | UI | Inline Worker rows in the conversation (like tool/command steps). Click opens a **Worker pane** (split or full) with live output and kind-aware controls. Roster subtitle shows active Worker count + most important one. One **Workers** rail list replaces Activity / Runs. Finished Workers collapse into system events; stale TTL → `stale` + dismiss. |
| e | Control | Records declare `capabilities` + a `control` channel: file inbox for local agents (launcher polls), `sessions_send` for Gateway subagents, provider follow-up APIs for cloud agents. Unsupported controls are hidden. |
| f | Retention | Terminal Workers prune after N days (default 14) with the memory cleanup scheduler once workspace GC exists; until then Desktop may skip expired terminal records in the list. |
| g | Ship order | Three stacked PRs (below). |

## Goal

On any device, opening Maru shows every Worker a bot is orchestrating, live: background exec, subagents, local coding agents, cloud agents, CI runs, and PRs it is waiting on — and lets the owner steer, take control, or stop when the kind supports it.

## User stories

- I open Maru on a second device and see the same live Workers for a bot within seconds.
- A Worker appears inline in the chat where the bot started it; I click it and get a Worker pane with output and controls.
- I launch a local coding agent with the wrapper, steer it from Maru, and watch it finish with the right status.
- Optional adapters keep a Cursor Cloud Agent and a GitHub Actions / PR Worker updated without personal config in the repo.
- Finished work becomes a quiet system event; stale writers show as unknown/stale and I can dismiss them.

## Scope

| In | Out |
| --- | --- |
| Spec 0021 + shared `@chaeyn/maru-jobs` schema / validate / merge / control | Forking or patching OpenClaw |
| Desktop bridge/IPC list + watch + steer/stop/take-control/release | Replacing tmux run attach (spec 0005) — Workers reuse it for take control |
| Skill CLI + launcher control pickup + optional cloud/CI adapters | Mandatory cloud credentials in Maru |
| Workers UI (inline rows, Worker pane, roster subtitle, rail list, stale, events) | Multi-human shared bots |

## Design

### Worker record

Path: `work/jobs/<job-id>.json` under the bot workspace (alongside `work/<task>/` from memory/artifacts). The path name stays `jobs` for compatibility; product language is **Workers**.

```json
{
  "version": 1,
  "id": "20261117-demo",
  "title": "Demo local agent",
  "kind": "local-agent",
  "where": { "kind": "gateway", "label": "gateway host" },
  "status": "running",
  "startedAt": "2026-11-17T10:00:00.000Z",
  "updatedAt": "2026-11-17T10:05:00.000Z",
  "progress": "Installing deps",
  "links": { "url": "https://example.com/job/1", "prUrl": "https://github.com/example/repo/pull/1" },
  "parentSessionKey": "agent:chief:main",
  "agentId": "chief",
  "stoppable": true,
  "nativeRef": "process:abc",
  "capabilities": ["steer", "takeControl", "release", "stop", "open"],
  "control": { "kind": "file", "path": "work/jobs/20261117-demo.control.json" }
}
```

| Field | Rules |
| --- | --- |
| `id` | `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` |
| `kind` | `exec` · `terminal` · `subagent` · `local-agent` · `cloud-agent` · `ci` · `pr` · `cron` · `other` |
| `status` | `queued` · `running` · `waiting` · `blocked` · `done` · `failed` · `cancelled` · `stale` |
| `where.kind` | `gateway` · `node` · `cloud` · `unknown` |
| `capabilities` | Optional; defaults from kind. Values: `steer` · `stop` · `takeControl` · `release` · `open` |
| `control` | Optional channel: `file` (inbox path), `session` (`sessionKey` for `sessions_send`), or `provider` (`cursor-cloud` / `github` + `remoteId`) |
| Secrets | Forbidden in title, progress, links, or any other field (validator rejects common token shapes) |

Package: `@chaeyn/maru-jobs` (schema, parse/serialize, stale TTL, merge, roster pick, control inbox). The skill CLI stays dependency-free and mirrors the same JSON shape.

### Control channel

| Kind | Delivery | Who consumes |
| --- | --- | --- |
| `file` | Desktop enqueues into `work/jobs/<id>.control.json` (`pending[]`) | Launcher wrapper / local agent polls and acks |
| `session` | Desktop calls Gateway `sessions_send` (fallback `chat.send`) | Gateway subagent session |
| `provider` | Optional adapter follow-up / cancel APIs | Cursor Cloud / GitHub adapters (part 2) |

Actions: `steer` (text), `stop`, `release`. Take control does not go through the inbox — Desktop reuses the existing run/terminal takeover (spec 0005) when `takeControl` is in capabilities.

### Read path (Desktop)

1. Prefer Gateway `agents.workspace.list` `{ agentId, path: "work/jobs" }` then `agents.workspace.get` for each `*.json` entry (skip `*.control.json`).
2. Also try `agents.files.list` / `agents.files.get` for names under `work/jobs/` (bootstrap allowlist may reject these; see gaps).
3. Load native sources in parallel:
   - `sessions.processes.list` for the bot's main (and open child) session keys → kind `exec`
   - Subagent sessions already tracked by the assistant service → kind `subagent` with `control.kind=session`
   - `cron.runs` (recent) for that agent → kind `cron`
4. `mergeWorkerSources` keeps written records first; matching `nativeRef` / id suppresses native duplicates; resolve `capabilities` + default `control`.
5. Apply stale TTL (default 15 minutes without update on non-terminal status).
6. IPC: `workers:list` / `workers:watch` (poll while subscribed) plus `workers:steer|stop|take-control|release|dismiss`.

### Write path (skill)

Agents and launchers write JSON files into the workspace with the CLI. Preferred host path is the agent's own workspace `work/jobs/`. Remote Maru clients do not need the write; they only read through the Gateway.

`agents.files.set` may refuse `work/jobs/*` today (allowlist). Until upstream accepts those names (or adds workspace write), writers use on-host filesystem tools / the skill CLI on the Gateway machine. Documented as a gap. Control inboxes share that gap for remote writers.

### UI (phase 3)

- **Inline Worker rows** in the conversation where the bot started them (same visual family as tool/command steps): `Worker · <kind/engine> · <title> · <status> <elapsed>`.
- **Worker pane** (Aside-like second column next to chat, or full screen): live output/transcript, where it runs, links, and controls — Message/steer, Take control, Release, Stop, Open. Hide controls the kind cannot support.
- Roster subtitle / hover: active Worker count + `pickRosterWorker` (blocked → waiting → running → queued → stale).
- Right rail: one **Workers** tab replaces **Activity** and **Runs**. Filters by status. New terminal / New run actions stay in this list's header.
- Terminal Workers emit a local system event once, then drop from the live inline strip.
- Stale rows show "unknown/stale" and offer Dismiss.

### Security

- No secrets in records or log tails shown in the UI (redact common patterns; store only short progress lines).
- Stop / steer use existing Gateway / runs paths with audit ([0003](0003-approvals-and-safety.md)).
- Fixtures use synthetic ids (`test-box`, `example.com`).

## Ship order

| Part | Delivers | Base |
| --- | --- | --- |
| 1 (this PR) | Spec 0021 Workers + `@chaeyn/maru-jobs` (+ control) + Desktop list/watch/control IPC merge | `main` |
| 2 | `skills/maru-jobs` CLI (presented as Workers), launcher control pickup, optional Cursor Cloud / GitHub adapters + tests | part 1 |
| 3 | Inline Worker rows, Worker pane + controls, roster subtitle, Workers rail, stale + system events | part 2 |

## Gateway gaps

Implement what is possible; degrade in the UI. List for every stacked PR.

1. **`agents.files.*` allowlist.** List/get/set cover bootstrap memory files. Arbitrary `work/jobs/<id>.json` (and `.control.json`) names are often rejected. **Needed for device-independent writes and control inboxes through RPC.** Upstream: expand allowlist or add workspace write (`agents.workspace.set` / delete). Workaround: skill writes on the Gateway host filesystem; Desktop reads via `agents.workspace.list|get` when available.
2. **No `agents.workspace.set` / delete.** Protocol (2026.11.3) has `agents.workspace.list` and `agents.workspace.get` only (`operator.read`). Clients cannot create or prune worker / control files through workspace RPCs. **Needed for remote writers, steer inboxes, and retention GC.**
3. **No `agents.files.delete`.** Retention cannot unlink terminal worker JSON via RPC; overwrite-empty is a poor substitute for many files. Aligns with memory/artifacts gap list on #214.
4. **Process list is per session.** `sessions.processes.list` needs a session key. Maru must enumerate main + known child sessions; there is no global "all processes for agent" operator RPC. Background durable processes outside those sessions may be invisible until a record exists.
5. **Remote `host=node` exec has no process session.** OpenClaw docs: node `system.run` is synchronous and does not create a `process` session even when `process` is enabled. Node-side long work needs a written worker record (skill / wrapper) to appear live.
6. **Cron run history shape varies.** `cron.runs` filters and payloads differ by Gateway vintage; Maru treats parse failures as an empty native cron set and still shows written records.
7. **No push watch for workspace files.** Clients poll `workers:watch` (few seconds). Upstream file-change events would cut latency.
8. **Stop / steer coverage is uneven.** Process stop uses `sessions.processes.stop` when `canStop`. Subagents use `sessions_send`. Local tmux agents use the control inbox + runs take-control. Cloud / CI / PR kinds need adapter APIs; until then those controls stay hidden.
9. **`sessions_send` naming varies.** Some Gateway builds expose chat send under different method names; Desktop tries `sessions_send` then `chat.send` and records a `sessions-send` gap on failure.

## Test plan

Part 1:

- Package tests: parse reject secrets / bad links; merge suppresses native duplicates; stale TTL; roster priority; control defaults + inbox enqueue.
- Desktop tests: mocked Gateway workspace + process + cron merge through IPC list; control write gap when files.set is refused.
- `npm run check`.

Later parts: skill CLI start/update/finish/list + control poll; launcher exit mapping; UI inline rows / Worker pane / dismiss stale / finished system event.

## Open questions

1. Whether OpenClaw adds `agents.workspace.set` before Maru grows a node-local write fallback for non-Gateway writers.
2. Default stale TTL (15m) vs per-kind overrides for CI waits.
3. Whether dismissed stale ids sync across devices (needs a small `work/jobs/.dismissed.json` or local-only hide).

## Sources

- [OpenClaw exec / process](https://docs.openclaw.ai/tools/exec)
- [OpenClaw subagents](https://docs.openclaw.ai/tools/subagents)
- [OpenClaw automations / cron](https://docs.openclaw.ai/automation/cron-jobs/how-it-works)
- [OpenClaw agent workspace](https://docs.openclaw.ai/concepts/agent-workspace)
- `@openclaw/gateway-protocol` 2026.11.3 (`agents.files.*`, `agents.workspace.*`, `sessions.processes.*`, `cron.runs`)
- Owner comment on #232 (Workers rename + Aside-like inline + Worker pane)
