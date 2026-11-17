# 0021. Orchestrated jobs (device-independent live work)

- Status: draft
- Milestone: M2 (Desktop workspace)
- Issue: #232
- Related: [PRODUCT.md](../PRODUCT.md) §4.9, [DESIGN.md](../../DESIGN.md), specs [0005](0005-background-runs.md)·[0013](0013-m2-workspace-shell.md)·[0018](0018-agent-first-conversations.md)·[0020 memory/artifacts on #214](https://github.com/chaeyn/maru/pull/214), OpenClaw docs (exec / process, subagents, agents.files, automations)

## Decisions

Owner request for #232 (2026-11-17). Maru stays generic and open source; no personal hosts, paths, or tokens in records, fixtures, or docs.

| # | Topic | Decision |
| --- | --- | --- |
| a | Truth | One job record format per bot, stored in that bot's Gateway workspace at `work/jobs/<job-id>.json`. Every Maru client reads the same set. |
| b | Writers | Bundled skill + dependency-free CLI (`skills/maru-jobs`, `maru-job start\|update\|finish\|list`) plus optional launcher / cloud / CI adapters. |
| c | Native merge | Gateway process/exec sessions, subagents, and cron runs are merged from their own RPCs and never duplicated when a written record claims them via `nativeRef`. |
| d | UI | Live job cards under the bot's latest message; roster subtitle shows the most important active job; one **Jobs** rail list replaces the Activity / Runs split; finished jobs collapse into system events; stale TTL → `stale` + dismiss. |
| e | Retention | Terminal jobs prune after N days (default 14) with the memory cleanup scheduler once workspace GC exists; until then Desktop may skip expired terminal records in the list. |
| f | Ship order | Three stacked PRs (below). |

## Goal

On any device, opening Maru shows every job a bot is orchestrating, live: background exec, subagents, local coding agents, cloud agents, CI runs, and PRs it is waiting on.

## User stories

- I open Maru on a second device and see the same live jobs for a bot within seconds.
- I launch a local coding agent with the wrapper and watch a live card until it finishes with the right status.
- Optional adapters keep a Cursor Cloud Agent and a GitHub Actions / PR job updated without personal config in the repo.
- Finished work becomes a quiet system event; stale writers show as unknown/stale and I can dismiss them.

## Scope

| In | Out |
| --- | --- |
| Spec 0021 + shared `@chaeyn/maru-jobs` schema / validate / merge | Forking or patching OpenClaw |
| Desktop bridge/IPC list + watch + merge | Replacing tmux run attach (spec 0005) in this issue |
| Skill CLI + launcher + optional cloud/CI adapters | Mandatory cloud credentials in Maru |
| Jobs UI (cards, roster subtitle, rail list, stale, events) | Multi-human shared bots |

## Design

### Job record

Path: `work/jobs/<job-id>.json` under the bot workspace (alongside `work/<task>/` from memory/artifacts).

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
  "nativeRef": "process:abc"
}
```

| Field | Rules |
| --- | --- |
| `id` | `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` |
| `kind` | `exec` · `terminal` · `subagent` · `local-agent` · `cloud-agent` · `ci` · `pr` · `cron` · `other` |
| `status` | `queued` · `running` · `waiting` · `blocked` · `done` · `failed` · `cancelled` · `stale` |
| `where.kind` | `gateway` · `node` · `cloud` · `unknown` |
| Secrets | Forbidden in title, progress, links, or any other field (validator rejects common token shapes) |

Package: `@chaeyn/maru-jobs` (schema, parse/serialize, stale TTL, merge, roster pick). The skill CLI stays dependency-free and mirrors the same JSON shape.

### Read path (Desktop)

1. Prefer Gateway `agents.workspace.list` `{ agentId, path: "work/jobs" }` then `agents.workspace.get` for each `*.json` entry.
2. Also try `agents.files.list` / `agents.files.get` for names under `work/jobs/` (bootstrap allowlist may reject these; see gaps).
3. Load native sources in parallel:
   - `sessions.processes.list` for the bot's main (and open child) session keys → kind `exec`
   - Subagent sessions already tracked by the assistant service → kind `subagent`
   - `cron.runs` (recent) for that agent → kind `cron`
4. `mergeJobSources` keeps written records first; matching `nativeRef` / id suppresses native duplicates.
5. Apply stale TTL (default 15 minutes without update on non-terminal status).
6. IPC: `jobs:list` / `jobs:watch` (poll while subscribed) so every window sees the same merge.

### Write path (skill)

Agents and launchers write JSON files into the workspace with the CLI. Preferred host path is the agent's own workspace `work/jobs/`. Remote Maru clients do not need the write; they only read through the Gateway.

`agents.files.set` may refuse `work/jobs/*` today (allowlist). Until upstream accepts those names (or adds workspace write), writers use on-host filesystem tools / the skill CLI on the Gateway machine. Documented as a gap.

### UI (phase 3)

- Live cards under the bot's latest assistant message: title, where, elapsed, status, open link/log, stop when `stoppable`.
- Roster subtitle / hover: `pickRosterJob` (blocked → waiting → running → queued → stale).
- Right rail: one **Jobs** tab replaces **Activity** and **Runs**. Filters by bot and status. New terminal / New run actions move into this list's header (same capabilities as today's Runs panel).
- Terminal jobs emit a local system event once, then drop from the live card strip.
- Stale rows show "unknown/stale" and offer Dismiss (client-side hide; optional finish write when writable).

### Security

- No secrets in records or log tails shown in the UI (redact common patterns; store only short progress lines).
- Stop uses existing Gateway / runs stop paths with audit ([0003](0003-approvals-and-safety.md)).
- Fixtures use synthetic ids (`test-box`, `example.com`).

## Ship order

| Part | Delivers | Base |
| --- | --- | --- |
| 1 (this PR) | Spec 0021 + `@chaeyn/maru-jobs` + Desktop list/watch IPC merge | `main` |
| 2 | `skills/maru-jobs` CLI, launcher wrapper, optional Cursor Cloud / GitHub adapters + tests | part 1 |
| 3 | Live cards, roster subtitle, Jobs rail, stale + system events | part 2 |

## Gateway gaps

Implement what is possible; degrade in the UI. List for every stacked PR.

1. **`agents.files.*` allowlist.** List/get/set cover bootstrap memory files. Arbitrary `work/jobs/<id>.json` names are often rejected. **Needed for device-independent writes through RPC.** Upstream: expand allowlist or add workspace write (`agents.workspace.set` / delete). Workaround: skill writes on the Gateway host filesystem; Desktop reads via `agents.workspace.list|get` when available.
2. **No `agents.workspace.set` / delete.** Protocol (2026.11.3) has `agents.workspace.list` and `agents.workspace.get` only (`operator.read`). Clients cannot create or prune job files through workspace RPCs. **Needed for remote writers and retention GC.**
3. **No `agents.files.delete`.** Retention cannot unlink terminal job JSON via RPC; overwrite-empty is a poor substitute for many files. Aligns with memory/artifacts gap list on #214.
4. **Process list is per session.** `sessions.processes.list` needs a session key. Maru must enumerate main + known child sessions; there is no global "all processes for agent" operator RPC. Background durable processes outside those sessions may be invisible until a record exists.
5. **Remote `host=node` exec has no process session.** OpenClaw docs: node `system.run` is synchronous and does not create a `process` session even when `process` is enabled. Node-side long work needs a written job record (skill / wrapper) to appear live.
6. **Cron run history shape varies.** `cron.runs` filters and payloads differ by Gateway vintage; Maru treats parse failures as an empty native cron set and still shows written records.
7. **No push watch for workspace files.** Clients poll `jobs:watch` (few seconds). Upstream file-change events would cut latency.
8. **Stop coverage is uneven.** Process stop uses `sessions.processes.stop` when `canStop`. Local tmux agents use runs stop. Cloud / CI / PR kinds are not stoppable from Maru unless an adapter documents a safe cancel API.

## Test plan

Part 1:

- Package tests: parse reject secrets / bad links; merge suppresses native duplicates; stale TTL; roster priority.
- Desktop tests: mocked Gateway workspace + process + cron merge through IPC list.
- `npm run check`.

Later parts: skill CLI start/update/finish/list; launcher exit mapping; UI cards / Jobs list / dismiss stale / finished system event.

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
