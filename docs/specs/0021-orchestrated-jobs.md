# 0021. Workers (device-independent live work)

- Status: draft
- Milestone: M2 (Desktop workspace)
- Issue: #232, #252 (control gaps), #293 (one Worker list per chat), #258 (Workers are delegated agents only), #259 (terminal Workers in the pane)
- Related: [PRODUCT.md](../PRODUCT.md) §4.9, [DESIGN.md](../../DESIGN.md), specs [0005](0005-background-runs.md)·[0013](0013-m2-workspace-shell.md)·[0018](0018-agent-first-conversations.md)·[0020 memory/artifacts on #214](https://github.com/chaeyn/maru/pull/214), OpenClaw docs (exec / process, subagents, agents.files, automations)

## Decisions

Owner request for #232 (2026-11-17), updated the same day: call them **Workers**. Maru stays generic and open source; no personal hosts, paths, or tokens in records, fixtures, or docs.

| # | Topic | Decision |
| --- | --- | --- |
| a | Truth | One worker record format per bot, stored in that bot's Gateway workspace at `work/jobs/<id>.json` (stable on-disk path). Every Maru client reads the same set. |
| b | Writers | Bundled skill + dependency-free CLI (`skills/maru-jobs`, `maru-job start\|update\|finish\|list`) plus optional launcher / cloud / CI adapters. Present as Workers in docs/UI; CLI package name stays `maru-jobs`. |
| c | Native merge | Gateway subagents and cron runs are merged from their own RPCs and never duplicated when a written record claims them via `nativeRef`. Gateway exec / process sessions are not merged (see What is a Worker). |
| d | UI | One Worker list per conversation, pinned above the composer (like Aside's subagent list), plus a "Started Worker" step in the turn that started each one (#293). Click opens a **Worker pane** (split or full) with live output and kind-aware controls. Roster subtitle shows active Worker count + most important one. One **Workers** rail list replaces Activity / Runs. Status changes show only in that list, never as rows of their own (desktop notifications still fire); stale TTL → `stale` + dismiss. |
| e | Control | Records declare `capabilities` + a `control` channel: file inbox for local agents (launcher polls), `sessions.send` / `sessions.abort` for Gateway subagents, and the same file inbox drained by the Cursor Cloud / GitHub adapters for provider Workers. Unsupported controls are hidden. |
| f | Retention | Terminal Workers prune after N days (default 14) with the memory cleanup scheduler once workspace GC exists; until then Desktop may skip expired terminal records in the list. |
| g | Ship order | Three stacked PRs (below). |

## Goal

On any device, opening Maru shows every Worker a bot is orchestrating, live: subagents, local coding agents, cloud agents, CI runs, and PRs it is waiting on — and lets the owner steer, take control, or stop when the kind supports it.

### What is a Worker

A Worker is work the bot hands to another agent or system and then tracks. Nothing else is a Worker.

| Worker | Not a Worker |
| --- | --- |
| A local agent CLI started through the `maru-jobs` launcher (Claude Code, Cursor, Antigravity, any `--bin`): a `local-agent` or `terminal` record | The bot's own `exec` tool calls, foreground or background |
| A cloud agent (Cursor Cloud and similar): a `cloud-agent` record | The bot's `process` tool calls (poll, log, kill) on its background exec |
| An OpenClaw subagent (`sessions_spawn` child) | Gateway `sessions.processes.*` sessions |
| A CI run or PR the bot tracks with a record (`ci`, `pr`) | |

The bot's own tool work shows in its turn, in the "Worked for" disclosure above its reply, one step per tool call like every other tool. Desktop never reads `sessions.processes.list` for Workers, and the record schema has no `exec` kind, so a record of that kind fails validation.

## User stories

- I open Maru on a second device and see the same live Workers for a bot within seconds.
- The chat shows the bot's Workers as one list above the composer, and the turn that started each one says so; I click a Worker and get a Worker pane with output and controls.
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
  "instruction": "Fix the flaky login test and open a PR.",
  "engine": "claude",
  "output": "ready\nall 12 tests pass",
  "transcript": [
    { "kind": "user", "text": "Fix the flaky login test and open a PR." },
    { "kind": "tool", "tool": "Bash", "title": "Bash Run the tests", "status": "error" },
    { "kind": "assistant", "text": "Found the race; all 12 tests pass now." }
  ],
  "attach": { "kind": "tmux", "target": "maru-jobs:20261117-demo" },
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
| `kind` | `terminal` · `subagent` · `local-agent` · `cloud-agent` · `ci` · `pr` · `cron` · `other` |
| `status` | `queued` · `running` · `waiting` · `blocked` · `done` · `failed` · `cancelled` · `stale` |
| `where.kind` | `gateway` · `node` · `cloud` · `unknown` |
| `capabilities` | Optional; defaults from kind. Values: `steer` · `stop` · `takeControl` · `release` · `open` · `rerun` (CI / PR) |
| `control` | Optional channel: `file` (inbox path), `session` (`sessionKey` for `sessions.send` / `sessions.abort`), or `provider` (`cursor-cloud` / `github` + `remoteId`; requests go to the `work/jobs/<id>.control.json` inbox the adapter drains) |
| `instruction` | Optional. The task the Worker was given, up to 8000 characters. Shown as the first user turn of the Worker's conversation. |
| `engine` | Optional short name of what runs the Worker (`claude`, `cursor`, `codex`, …). The UI maps known names to "Claude Code", "Cursor", and so on. |
| `output` | Optional redacted tail of the Worker's terminal output (newest last, up to 8000 characters). Writers strip escape codes and redact credential-looking lines; a value that still looks like a credential is dropped at parse time while the record stays. |
| `transcript` | Optional. The Worker's own conversation, oldest first, up to 200 turns: `{ kind: "user" \| "assistant", text }` (up to 2000 characters) or `{ kind: "tool", tool, title, status? }` with `status` `done` or `error`. Writers build it from what the agent records (the launcher reads Claude Code's session JSONL), never from terminal scrollback, and redact credential-looking text; a turn that still looks like a credential is dropped at parse time. |
| `claudeSessionId` | Optional, writer bookkeeping. The Claude Code session id the launcher passed, so `job.mjs reconcile` can read the session later. Desktop ignores it. |
| `attach` | Optional `{ "kind": "tmux", "target": "session:window" }`. Take control and Release show only when it is set. |
| `agentId` | Owner bot. When missing, the owner is the agent of `parentSessionKey`, then of a `session` control channel; a workspace record with neither belongs to the bot whose workspace holds it. |
| Secrets | Forbidden in title, progress, links, or any other field (validator rejects common token shapes) |

Package: `@chaeyn/maru-jobs` (schema, parse/serialize, stale TTL, merge, roster pick, control inbox). The skill CLI stays dependency-free and mirrors the same JSON shape.

### Control channel

| Kind | Delivery | Who consumes |
| --- | --- | --- |
| `file` | Desktop appends to `work/jobs/<id>.control.json` (`pending[]`) through `sessions.files.get` + `sessions.files.set` (see below) | Launcher wrapper / local agent polls and acks |
| `session` | Steer: `sessions.send` (fallback `chat.send`). Stop: `sessions.abort { key, clearQueued: true }`, which also cancels the subagent's own children (fallback `chat.abort { sessionKey }`) | Gateway subagent session |
| `provider` | Same inbox file as `file` | `adapters/cursor-cloud.mjs` (follow-up / steer run, cancel run) and `adapters/github.mjs` (re-run, cancel) on each `sync` / `watch` pass |

Actions: `steer` (text), `stop`, `release`, `rerun`. A control shows only when Desktop can reach the Worker for it: steer, stop, and rerun need a control channel (stop also works for a native Gateway process), Take control and Release need `attach`. Unreachable controls are hidden, never shown broken.

**Writing the inbox through the Gateway.** `agents.files.set` refuses `work/jobs/*` (`unsupported file`; checked against OpenClaw 2026.11.3). `sessions.files.set` writes any *existing* file inside a session's workspace with a SHA-256 compare-and-swap (`expectedHash` from `sessions.files.get`), and a bot session's file root is the bot workspace. So:

1. The writer (launcher, adapter) creates the inbox file before the record, on the Gateway host.
2. Desktop reads it with `sessions.files.get { sessionKey, agentId, path }` and writes it with `sessions.files.set { …, content, expectedHash }`, first through the session that started the Worker (`parentSessionKey`), then the bot's main session. A `session_file_conflict` (the launcher rewrote it) reads again, up to three tries.
3. A Gateway without those methods falls back to `agents.workspace.get` + `agents.files.set`. When nothing can write it, the error names the inbox path.

The session must be materialized (the bot has chatted). The inbox has two writers, Desktop (appends to `pending`, keeps the last 50) and the launcher or adapter (moves handled requests to `processed`). The launcher merges its result onto a fresh read of the file, so a request Desktop appends while the launcher handles another stays pending.

**Take control.** `workers:take-control` returns the record's `attach` target and `where`. With tmux, the launcher also registers its window as a spec [0005](0005-background-runs.md) run under the runs root (`--runs-root`, `MARU_RUNS_ROOT`, else `~/.maru/runs`; `notify=0`, since the Worker record reports the finish). Desktop finds the run with the Worker's id at any Workspaces location (this computer or an ssh host), switches the Worker pane to Terminal, and asks that terminal for the keyboard as soon as it attaches. Release puts it back to watching and sends `release` to the inbox. A Worker with no Maru run (its host is not a location) shows the `tmux attach` command instead.

### Read path (Desktop)

1. Prefer Gateway `agents.workspace.list` `{ agentId, path: "work/jobs" }` then `agents.workspace.get` for each `*.json` entry (skip `*.control.json`).
2. Also try `agents.files.list` / `agents.files.get` for names under `work/jobs/` (bootstrap allowlist may reject these; see gaps).
3. Load native sources in parallel:
   - Subagent sessions already tracked by the assistant service → kind `subagent` with `control.kind=session`
   - `cron.runs` (recent) for that agent → kind `cron`
4. `mergeWorkerSources` keeps written records first; matching `nativeRef` / id suppresses native duplicates; resolve `capabilities` + default `control`.
4a. **Ownership.** Every list passes one predicate, `isWorkerInScope` in `@chaeyn/maru-jobs`: a Worker shows only under the bot that owns it (see `agentId` above), a group thread (`agent:<id>:group-<slug>`) shows only the Workers it started, and the bot's own chats leave group Workers out. A cron run's owner comes from the run (`agentId` or its `sessionKey`), never from the request, because `cron.runs` may answer for every agent; a run with neither is dropped. Briefings narrows the bot's Workers to its routine runs in the renderer.
5. Apply stale TTL (default 15 minutes without update on non-terminal status).
6. IPC: `workers:list` / `workers:watch` (poll while subscribed) plus `workers:steer|stop|take-control|release|dismiss`. Each watch carries a renderer-chosen `watchId`; pushes are `{ watchId, snapshot }` and reach only that subscriber, so one window can follow several bots, and `workers:watch-stop` ends only that watch. A snapshot answers one `(agentId, sessionKey)`; the renderer ignores a snapshot for any other pair, so a bot switch never shows the previous bot's Workers. Polling is cheap when nothing changed (issue #332): a record file is read again only when `agents.workspace.list` reports a different `size` or `updatedAtMs` for it (a Gateway that reports neither is read every time), the parsed records are kept per Gateway connection, a watch sends a snapshot only when it differs from the last one it sent (ignoring `fetchedAt`), and the renderer stops its Workers watch and the roster-subtitle poll while the window is hidden and reads once when it is shown again. Notifications do not depend on these polls.

### Write path (skill)

Agents and launchers write JSON files into the workspace with the CLI. Preferred host path is the agent's own workspace `work/jobs/`. Remote Maru clients do not need the write; they only read through the Gateway.

`agents.files.set` refuses `work/jobs/*`, and `sessions.files.set` only rewrites existing files, so records and inboxes are created on the Gateway host (skill CLI, launcher, adapters). Remote clients append to existing inboxes through `sessions.files.set` (see Control channel).

### Finishing without a supervisor

The launcher's supervisor finishes a Worker when its agent exits, but it can die first (a caller that reaps its process group or cgroup takes a detached child with it). So the supervisor starts as its own `systemd-run --user` unit when a user manager exists, and the record never depends on it: `job.mjs reconcile` (run by the launcher before each launch, and from any heartbeat or cron on the Gateway host) finishes a tmux Worker whose window is gone (`done`), whose agent exited (`done`, or `failed` on a non-zero exit), or whose Claude Code session ended its last turn (`done`). The supervisor applies the same rules every poll, so both writers converge on the same record.

### UI (phase 3)

- **Worker dock**, the conversation's one Worker list, pinned above the composer. While any Worker runs it lists only running Workers (newest start first), so the "Workers · N running" header always counts its rows, and it collapses to that header. A finished Worker leaves the running list at once (its record's status, or a tmux Worker whose progress says "tmux window closed" or whose Maru run has no live window) and only shows in the "N Workers finished" line below until seen or dismissed. Each row: dot, title, activity line, engine and model, elapsed time. The activity line is the latest transcript step worded as an action while live ("Editing launch.mjs", "Running npm run check"), else `progress`, else the last output line that has real words once spinner, box-drawing, and TUI chrome glyphs are stripped; a finished Worker puts `progress` before its last step and falls back to its status; a live Worker with nothing meaningful shows no line. Finishes from the last 30 minutes the owner has not seen fold into that one "N Workers finished" line (alone once none runs) that opens the Workers pane or dismisses; opening, dismissing, or sending a message marks those finishes seen for the bot, keyed by Worker id and outcome rather than time (a stale Worker's `updatedAt` moves on every poll). Routine runs never appear.
- **Started Worker step.** The thread holds no Worker rows. The "Worked for" trace that was running when a Worker started gets one "Started Worker: <title>" step, unless another chat started the Worker. A Gateway subagent Worker already shows there as its spawn step or subagent row.
- **Status changes never add rows to the conversation.** A Worker finishing, failing, or stopping only changes its row in the Worker dock, so eight Workers reconciled at once still read as one "8 Workers finished" line, and a Worker from an earlier turn adds nothing to the current one. Desktop notifications (main's notices) still announce finishes.
- **Settled status.** A Worker with a tmux `attach` whose Maru run is known and has no live window, or a live Worker whose progress reads "tmux window closed", counts as done in every Worker surface (dock, rows, pane), even while its record still says running.
- **Workers pane** (the conversation's second column, one header row): the bot's Workers list, or one Worker's own conversation. The list has a "Running" section (running or needing input) above a "Finished" section (done, failed, stopped, stale; failed rows marked), each newest first; finished Workers last updated more than three days ago drop out of the list (the records stay until retention prunes them), and an empty section is hidden. The Worker dock keeps one list. A session Worker reads its child session. A Worker with a `transcript` shows it as the bot's own turn, through the same Thread items as a chat: the instruction as the user bubble (unless the transcript starts with one), assistant Markdown bubbles, one collapsed "Worked" step list per unbroken run of tool calls (turns carry no times, so it names no duration), a tool call without a status shown as running while the Worker is live, and the bot's "Thinking…" line while the Worker is live and did not reply last. Any other Worker shows `instruction`, "Worked for", `output`, and links. A Worker with a tmux `attach` gets a Conversation / Terminal toggle (Conversation by default, last choice remembered). Conversation is always available. Terminal shows the launcher's spec 0005 run live in the pane, watching until Take control, and Release returns it to watching. With no Maru run for the Worker, Terminal stays visible but disabled, and a hint line it points to with `aria-describedby` reads "Add <host> as a location in Settings → Workspaces to watch this terminal, or run `tmux attach -t <target>` there." The composer "Send follow-up to worker" steers, and while a stoppable Worker is live its composer shows Stop beside Send (disabled "Stopping…" until the Worker ends; hidden without the `stop` capability); Take control, Release, Open link, Full screen, and Stop sit in one header menu. Switching bots closes the pane. DESIGN.md "Worker dock" and "Workers pane" hold the details.
- Roster subtitle / hover: active Worker count + `pickRosterWorker` (blocked → waiting → running → queued → stale).
- Right rail: one **Workers** tab replaces **Activity** and **Runs**. Filters by status. New terminal / New run actions stay in this list's header.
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

Implement what is possible; degrade in the UI. Checked against OpenClaw 2026.11.3 with a throwaway Gateway (#252).

1. **`agents.files.*` allowlist.** `agents.files.set` answers `unsupported file "work/jobs/…"`; list/get/set cover bootstrap files only. Workaround in use: `sessions.files.get|set` on existing files. Still missing: creating a file remotely.
2. **No create / delete for workspace files.** `agents.workspace.*` is read-only; `sessions.files.set` rewrites existing files only and refuses new paths (`session_file_not_found`); there is no delete. A remote client cannot start a Worker record, create an inbox, or prune terminal records (retention GC). Upstream ask: `expectedMissing: true` on `sessions.files.set` (as `agents.files.set` already has) plus a delete, or `agents.workspace.set|delete`.
3. **`sessions.files.*` needs a materialized session.** On a bot that never chatted there is no session file root, and Desktop falls back (and fails) as above. Creating a session only to write a file would be a side effect Maru avoids.
4. **No terminal attach through the Gateway.** Take control attaches over Maru's own Workspaces locations (this computer, ssh hosts). A Worker on an OpenClaw node that is not also an ssh location only shows the `tmux attach` command; OpenClaw has no operator RPC that streams a node's tty (`worker.desktop.observe` covers cloud-worker desktops, not tmux). Mitigation: Maru recommends the Gateway host and paired nodes as ssh locations with the Worker runs folder (spec 0025).
5. **Cron run history shape varies.** Maru treats `cron.runs` parse failures as an empty native cron set and still shows written records.
6. **No push watch for workspace files.** Clients poll `workers:watch` (few seconds). Upstream file-change events would cut latency.
7. **Provider control needs a running adapter.** Cursor Cloud / GitHub requests wait in the inbox until `cursor-cloud.mjs` / `github.mjs` `sync` or `watch` runs on the Gateway host with the user's credentials (`CURSOR_API_KEY`, `gh`). Maru holds no provider credentials.
8. **`sessions_send` is a tool, not an RPC.** Earlier drafts called it from Desktop. Desktop now steers with `sessions.send` / `chat.send` and stops with `sessions.abort` / `chat.abort`.

### Upstream issue draft (not posted)

> **Title:** Let operator clients create and delete agent workspace files under a scoped path
>
> **Problem.** Clients that coordinate background work keep small JSON files in the agent workspace (for example `work/jobs/<id>.json` and a request inbox next to it). Today a client can read them (`agents.workspace.list|get`) and rewrite an existing one (`sessions.files.set` with `expectedHash`), but cannot create or delete one: `agents.files.set` rejects names outside the bootstrap set (`unsupported file`), `sessions.files.set` returns `session_file_not_found` for a new path, and there is no delete. `sessions.files.*` also needs a materialized session.
>
> **Ask.** One of: (a) `expectedMissing: true` on `sessions.files.set` plus `sessions.files.delete`, under the same containment and hash rules; or (b) `agents.workspace.set|delete` (`operator.write`) with an optional configurable allowlist of writable workspace prefixes (for example `work/`), the 2 MiB / UTF-8 limits of `agents.files.set`, and the same `expectedHash` / `expectedMissing` preconditions. A workspace file-change event would let clients stop polling.
>
> **Why.** Device-independent control: any paired client could start, steer, and clean up background work without shell access to the Gateway host.

## Test plan

Part 1:

- Package tests: parse reject secrets / bad links; merge suppresses native duplicates; stale TTL; roster priority; control defaults + inbox enqueue.
- Desktop tests: mocked Gateway workspace + subagent + cron merge through IPC list, with a running Gateway exec process that never becomes a Worker and shows as a step in the turn's "Worked for" trace; inbox append through `sessions.files` with a compare-and-swap retry; fallback and error when nothing can write it; subagent steer / stop through `sessions.send` / `sessions.abort` (and the `chat.abort` fallback).
- `npm run check`.

Later parts: skill CLI start/update/finish/list + control poll; launcher exit mapping; UI inline rows / Worker pane / dismiss stale / finished system event.

Real Gateway (`apps/desktop/src/main/assistant/workers.gateway.test.ts`, opt-in with `MARU_OPENCLAW_IT=1` and `openclaw` on PATH): a throwaway Gateway (isolated state dir, loopback, free port, test token) confirms `agents.files.set` refuses `work/jobs`, lists a Worker through `agents.workspace.*`, delivers steer and stop through `sessions.files` around a real launcher drain, and stops a session Worker with `sessions.abort`.

End to end (`apps/desktop/src/main/assistant/workers.e2e.test.ts`): the renderer Workers API → main IPC → the control inbox written through a directory-backed Gateway workspace → the real `launch.mjs` supervisor → a dummy agent CLI that echoes each line it reads. It checks the instruction and output reach the snapshot the UI reads, a follow-up reaches the agent and shows in its output, Stop ends it as `cancelled`, and, when tmux is installed, Take control returns an attachable `session:window` that Desktop's run discovery lists as a live run (and as stopped after Stop). Its directory-backed Gateway behaves like OpenClaw 2026.11: `agents.files.set` refuses `work/jobs`, and `sessions.files.set` rewrites existing files with a hash check.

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
