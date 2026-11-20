# 0020. Per-bot memory and artifacts folders

- Status: draft (phases 2–4 on stacked PRs; Closes #212 on part 4)
- Milestone: M2 (Desktop workspace)
- Issue: #212
- Related: [PRODUCT.md](../PRODUCT.md) §4 / §12.4, [DESIGN.md](../../DESIGN.md), specs [0003](0003-approvals-and-safety.md)·[0004](0004-memory-and-profile.md)·[0005](0005-background-runs.md)·[0018](0018-agent-first-conversations.md), OpenClaw docs (memory, agent workspace, memory search, dreaming, compaction)

## Decisions

Owner request for #212 (2026-11-17). Patterns come from public memory-settings UIs (per-type tabs, retention, history/undo) and from workspace-vs-chat practice (brief / decisions / results as files). Maru stays generic and open source; product names in Sources are references only.

| # | Topic | Decision |
| --- | --- | --- |
| a | Scope | Memory, work files, and artifacts are **per bot** (per Gateway agent workspace). Account-wide tools/skills stay as in [0018](0018-agent-first-conversations.md). |
| b | Layout | Each bot workspace gains a typed folder map under `memory/`, `work/`, `artifacts/`, and `shared/` (see Design). Map onto OpenClaw's existing files instead of replacing them. |
| c | OpenClaw mapping | Profile ↔ `USER.md`; Facts ↔ `MEMORY.md`; Episodic ↔ `memory/YYYY-MM-DD.md`. Desired subfolders (`memory/profile.md`, `memory/facts.md`, `memory/episodic/…`, `memory/sites/…`, `work/`, `artifacts/`, `shared/`) are the target layout; see Gateway gaps when RPCs cannot reach them yet. |
| d | Migration | Non-destructive. Existing `USER.md` / `MEMORY.md` / `memory/*.md` stay readable. Maru may add pointers, copies under the new layout when the Gateway accepts the path, and a one-line `history.log` entry. Never delete the legacy file during migration. |
| e | Per-turn loading | Inject only Profile + Facts + the active task's `brief.md` / `decisions.md`, under a ~20 000 character budget. Warn (do not silently truncate). Episodic, sites, old results, logs, and cache stay on-demand via `memory_search` / `memory_get`. |
| f | Settings UI | Settings → **Memory** (per bot): one tab per type, plus History. Delete item / delete all of type (typed confirmation; code needs an explicit choice), Export, episodic retention (`never` / `30` / `90` days). |
| g | Cleanup | Background: once a day (~04:00 local) plus a cheap size check on write. Cache / logs / episodic retention only. Never auto-delete durable memory (except episodic retention), `work/`, or `artifacts/code/`. Thresholds live in Settings. |
| h | Speaks up | Once per case, the bot surfaces a system event with action buttons (contradiction, unsaved fact, budget pressure, cleanup needs approval, new site working path). |
| i | Ship order | Four stacked PRs (below). This PR is docs only. |

## Goal

Split each bot's memory and artifacts into typed folders the user can inspect and control, keep OpenClaw's bootstrap files working, bound per-turn prompt cost, and let the bot ask before destructive or lossy choices.

## User stories

- I open Settings → Memory for a bot and see Profile, Facts, Episodic, Site memory, Work files, and Artifacts (Code / Logs / Cache) with count, size, and last change.
- I view or edit an item, delete one item, or delete all of a type after typing a confirmation. Code deletion needs an explicit choice.
- I export a type's files. I set episodic retention to never, 30 days, or 90 days.
- I open History and undo a Maru-recorded change when the prior content is still recoverable.
- After a long research job I find `work/<task>/brief.md`, `decisions.md`, and dated `result-*.md` files instead of hunting through chat.
- Cache and logs shrink on a schedule without touching Facts or Code. When cleanup would need to touch protected paths or a bot is over 2 GB, Maru asks first.
- When a new fact contradicts Facts, or the per-turn budget is nearly full, I see a system event with buttons (Replace, Save to Facts, Move to episodic, …).

## Scope

| In | Out |
| --- | --- |
| Spec 0020 + updates to [0004](0004-memory-and-profile.md) | Runtime code in this PR (phases 2–4) |
| Folder layout + OpenClaw mapping + non-destructive migration plan | Replacing OpenClaw dreaming / compaction |
| Per-turn loading budget + warning rules | Raising Gateway `bootstrapMaxChars` defaults for every install |
| Settings → Memory UX contract + History/undo rules | Merging memories across bots |
| Background cleanup policy + speaks-up event kinds | Auto-deleting `work/` or `artifacts/code/` |
| Gateway gap list (what Maru can do today vs needs upstream) | Forking or patching OpenClaw |

## Design

### Folder layout (per bot workspace)

```text
memory/
  profile.md          # preferences (~4 KB soft cap) — maps to USER.md
  facts.md            # durable facts / decisions (~12 KB soft cap) — maps to MEMORY.md
  episodic/YYYY-MM-DD.md
  sites/<domain-or-tool>.md
  history.log         # who / when / source for every Maru-visible change
work/<task>/
  brief.md
  decisions.md
  result-YYYYMMDD.md  # never overwritten
artifacts/
  code/               # never auto-deleted
  logs/
  cache/
shared/               # handoffs between bots + small manifest
```

OpenClaw still owns session bootstrap injection for `USER.md`, `MEMORY.md`, and dated `memory/YYYY-MM-DD.md` ([agent workspace](https://docs.openclaw.ai/concepts/agent-workspace), [memory](https://docs.openclaw.ai/concepts/memory)). Dreaming continues to promote keepers into `MEMORY.md` ([dreaming](https://docs.openclaw.ai/concepts/dreaming)). Compaction stays a session concern ([compaction](https://docs.openclaw.ai/concepts/compaction)); this spec does not change compaction policy.

### OpenClaw mapping and migration

| Maru type | Canonical OpenClaw path (today) | Target path | Migration |
| --- | --- | --- | --- |
| Profile | `USER.md` | `memory/profile.md` (alias) | Keep `USER.md` as write target for bootstrap. When Gateway accepts the target path, copy once and record history; leave `USER.md` in place. |
| Facts | `MEMORY.md` | `memory/facts.md` (alias) | Same as Profile. |
| Episodic | `memory/YYYY-MM-DD.md` | `memory/episodic/YYYY-MM-DD.md` | Read legacy flat daily files. Prefer target path for new days when writable; otherwise keep writing flat daily files. |
| Site memory | (none) | `memory/sites/<id>.md` | Create on first save when writable; otherwise gap. |
| Work files | (none; suggested in 0018) | `work/<task>/…` | Create on long-run completion when writable; otherwise gap. |
| Artifacts | (session `artifacts.*` is image-oriented) | `artifacts/{code,logs,cache}/` | Create when writable; otherwise gap. |
| History | (none) | `memory/history.log` | Append Maru-side mutations; if not writable via RPC, keep a redacted local mirror under Electron userData for UI undo of Maru edits only. |
| Shared | (none) | `shared/` | Handoffs when writable; otherwise gap. |

Migration is idempotent and non-destructive: never delete or empty a legacy file as part of laying out folders.

### Per-turn loading budget

| Always considered for injection | On demand (`memory_search` / `memory_get`) |
| --- | --- |
| Profile (`USER.md`) | Episodic days |
| Facts (`MEMORY.md`) | Site memory |
| Active task `brief.md` + `decisions.md` when a task is active | Old results, logs, cache, shared handoffs |

Budget: **~20 000 characters** across the injected set (aligned with OpenClaw `agents.defaults.bootstrapMaxChars` default of 20 000; `USER.md` keeps its separate ~4 000 cap). Soft caps: Profile ~4 KB, Facts ~12 KB.

When content would exceed the budget:

1. Do **not** silently truncate in Maru's loading helper.
2. Emit a warning to the Settings → Memory surface and a speaks-up system event when usage crosses **80%** or Facts would be cut.
3. Prefer dropping oldest active-task decisions lines only after the user confirms "Move to episodic" (or equivalent).

OpenClaw may still truncate bootstrap injection server-side; Maru surfaces that size when `agents.files.get` / list metadata shows it.

### Gateway RPCs Maru uses

Verified against `@openclaw/gateway-protocol` 2026.11.3:

| Action | Method | Scope |
| --- | --- | --- |
| List allowlisted agent files | `agents.files.list` `{ agentId }` | `operator.read` |
| Read one file | `agents.files.get` `{ agentId, name }` | `operator.read` |
| Write / overwrite one file | `agents.files.set` `{ agentId, name, content, expectedHash? \| expectedMissing? }` | `operator.admin` |
| Session image artifacts (not workspace folders) | `artifacts.list` / `get` / `download` | `operator.read` |
| Optional daily agent job | `cron.add` / `update` / `run` | `operator.admin` |

There is **no** `agents.files.delete` in the protocol. "Delete" in the UI means: overwrite with empty content only when that matches product intent for a bootstrap file, or remove via a future workspace-file RPC (see gaps). Conflict detection keeps using `expectedHash` / `expectedMissing` as in [0004](0004-memory-and-profile.md).

### Settings → Memory (per bot)

Settings gains a **Memory** section. The user picks a bot, then tabs:

| Tab | Shows | Actions |
| --- | --- | --- |
| Profile | `USER.md` (and alias if present) | View / Edit / Export / Delete (clear with typed confirm) |
| Facts | `MEMORY.md` | Same |
| Episodic | Daily files | View / Delete item / Delete all / Export / Retention (`never`·`30`·`90`) |
| Site memory | `memory/sites/*` when available | View / Edit / Delete / Export |
| Work files | `work/**` when available | View / Delete item / Export (no auto-clean) |
| Artifacts: Code | `artifacts/code/**` | View / Delete item / Delete all (explicit choice) / Export |
| Artifacts: Logs | `artifacts/logs/**` | View / Delete / Export; cleanup thresholds |
| Artifacts: Cache | `artifacts/cache/**` | View / Delete / Export; cleanup thresholds |
| History | `history.log` (+ local mirror) | List changes; **Undo** when prior bytes are retained |

Delete-all requires typing the type name (and for Code, an extra explicit acknowledgment). Export downloads Markdown (or a zip of several files) on the client; contents never enter the git repo.

Right-rail **Memory** (M1) remains a quick editor for Profile / Facts / recent episodic. Settings → Memory is the full control surface.

### Maru Server bots

A Maru Server bot (spec 0027, task 1.11d) uses the same Settings → Memory and right-rail editors. The desktop picks the backend by the bot's kind:

| Type | Maru Server source |
| --- | --- |
| Profile | The shared `profile.md` through `profile.read` / `profile.write`. One file for every server bot; it sits outside the bot folders |
| Facts | `memory/facts.md` through `bot.files.read` / `bot.files.write` |
| Episodic, Site memory, Work files, Artifacts, Shared | `bot.files.list` with the folder (`memory/episodic`, `memory/sites`, `work`, `artifacts/code`, …) |
| History | The local mirror only |

`modifiedAt` stands in for the Gateway hash: a save sends it as `baseModifiedAt`, and a `conflict` reloads the newer copy. Delete unlinks the file with `bot.files.delete`; clearing the shared profile writes it empty. A failed save keeps the edited text and shows the server's reason in place. There is nothing to migrate, so the migration row is hidden.

### Background cleanup

| Trigger | Behavior |
| --- | --- |
| Daily ~04:00 local | Full pass for every bot Maru can reach |
| On write (size check) | Cheap totals; enqueue cleanup if over threshold |

| Target | Policy |
| --- | --- |
| Cache | Drop unused >7 days or over 500 MB per bot, oldest first |
| Logs | Keep 14 days, max 200 MB per bot; gzip after 2 days when the runtime can |
| Episodic | Follow retention **after** a dreaming pass that has had a chance to promote keepers into Facts / sites |
| Memory (Profile/Facts/sites), `work/`, `artifacts/code/` | **Never** auto-delete |

Each run appends one line to `history.log` (or the local mirror). Thresholds are editable under Settings → Memory (and mirrored in cleanup settings storage). If cleanup would need protected paths or a bot exceeds **2 GB**, Maru asks via speaks-up instead of deleting.

Scheduler placement: prefer a Maru desktop timer while the app runs; optionally a Gateway `cron` job that only reminds or runs an allowlisted maintenance skill. True always-on deletion of cache/logs still needs workspace file RPCs (gap).

### Bot speaks up (system events)

Shown once per case in that bot's conversation as a system event row with action buttons (extends [0018](0018-agent-first-conversations.md) system events / #206 rows):

| Case | Actions |
| --- | --- |
| New fact contradicts Facts | Replace / Keep both / Dismiss |
| Something worth saving was not saved | Save to Facts / Dismiss |
| Per-turn budget >80% or Facts truncated | Move oldest to episodic / Open Memory / Dismiss |
| Cleanup needs code/work or bot >2 GB | Review cleanup / Allow once / Dismiss |
| New working path on a site | Save site memory / Dismiss |

Events stay free of secrets and personal payloads (same privacy rule as AGENTS.md).

### Implementation phases (stacked PRs)

| Phase | Ships | Base |
| --- | --- | --- |
| 1 (this PR) | Spec 0020 + 0004 update + Gateway gaps | `main` |
| 2 | Folder mapping helpers (`shared/memory-layout.ts`), non-destructive migration, per-turn budget + warnings, bridge/IPC list·read·write·delete-by-type via `agents.files.*` (clear = overwrite empty; true unlink still a gap) | phase 1 |
| 3 | Settings → Memory page (tabs, delete, export, retention, History/undo) + DESIGN.md | phase 2 |
| 4 | Background cleanup scheduler + speaks-up events with action buttons | phase 3 |

## Gateway gaps

Documented for every stacked PR. Implement what is possible; degrade gracefully in the UI.

1. **Allowlisted files only.** `agents.files.list` / `get` / `set` manage bootstrap and memory documents on an allowlist (`USER.md`, `MEMORY.md`, dated `memory/YYYY-MM-DD.md`, and other bootstrap names). They do **not** recursively list or mutate arbitrary workspace paths (`work/**`, `artifacts/**`, `shared/**`, `memory/sites/**`, `memory/history.log`, nested `memory/episodic/**`). **Needed by phases 2–4.** Upstream: workspace-scoped file RPCs (or an expanded allowlist + glob list). Tracked publicly as OpenClaw file-browser / workspace-management discussions.
2. **No `agents.files.delete`.** Protocol has list/get/set only. UI "delete" cannot unlink a file today; Maru can only overwrite allowlisted content (and must say so). **Needed by phase 3.** Upstream: `agents.files.delete` with hash precondition, or workspace delete with audit.
3. **No recursive size inventory.** Cleanup and per-type totals for cache/logs/code need list+stat of arbitrary trees. **Needed by phases 3–4.**
4. **No first-class daily maintenance job for workspace GC.** `cron.*` runs agent turns, not a host file-GC API. Dreaming already consolidates into `MEMORY.md` but does not enforce Maru cache/log quotas. **Needed by phase 4.** Workaround: Maru-local scheduler while the desktop app is open; optional cron that only emits a speaks-up reminder.
5. **Session `artifacts.*` ≠ workspace `artifacts/`.** Gateway `artifacts.list` is session/run image artifacts, not the on-disk `artifacts/code|logs|cache` folders in this spec. Do not overload that RPC.
6. **Bootstrap truncation is server-side.** OpenClaw may truncate injected bootstrap copies while keeping disk intact. Maru warns using file sizes and budget rules; it does not patch Gateway injection.

## Security and approvals

- Writes and deletes need `operator.admin` and follow [0003](0003-approvals-and-safety.md) confirmation + audit.
- Typed confirmation for delete-all; extra acknowledgment for Code.
- No secrets, tokens, or personal note contents in the repo, tests, or PR text. Fixtures stay synthetic (`test-box`, `Test Person`, `example.com`).
- Export stays on the user's machine; Maru does not upload memory files.

## Test plan

Docs PR (#212 phase 1):

- `npm run check` on the branch (includes markdownlint).
- Spec references OpenClaw memory / workspace / search / dreaming / compaction behavior without copying private data.
- Gateway gaps listed with the phase that needs each.

Implementation (later phases):

- Phase 2: mapping helpers round-trip legacy names; migration leaves originals; budget helper warns at 80% and refuses silent truncate; IPC covers list/read/write/delete-by-type against a mocked Gateway; missing methods surface as gaps in the API result.
- Phase 3: Settings Memory tabs render fake snapshots; typed delete-all; export; retention persistence; History undo restores prior content when retained.
- Phase 4: cleanup dry-run respects never-touch rules; scheduler fires daily + on-write; speaks-up events expose actions once per case.

## Open questions

1. Whether OpenClaw will expand `agents.files.*` allowlist to `memory/**` and add delete before Maru grows a node-local workspace fallback.
2. Whether `shared/` handoffs use a tiny manifest format owned by Maru or an upstream convention.
3. Whether History undo keeps prior blobs only for Maru-authored edits, or also snapshots Gateway-side dreaming rewrites when readable.

## Sources

Public references for the product direction (not dependencies, not copied UI):

- [Aside memory help](https://docs.aside.com/help/memory) — Settings → Memory overview / history / configure, retention, on-device markdown.
- [Aside memory feature](https://aside.com/features/memory)
- [AI agent workspace vs chat history](https://openbot.run/guides/ai-workspace-vs-chat) — brief / decisions / results as workspace files.
- [OpenClaw memory](https://docs.openclaw.ai/concepts/memory)
- [OpenClaw agent workspace](https://docs.openclaw.ai/concepts/agent-workspace)
- [OpenClaw memory search](https://docs.openclaw.ai/concepts/memory-search)
- [OpenClaw dreaming](https://docs.openclaw.ai/concepts/dreaming)
- [OpenClaw compaction](https://docs.openclaw.ai/concepts/compaction)
