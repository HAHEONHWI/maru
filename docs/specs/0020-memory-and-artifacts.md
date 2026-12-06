# 0020. Per-bot memory and artifacts folders

- Status: draft (phases 2–4 on stacked PRs; Closes #212 on part 4)
- Milestone: M2 (Desktop workspace)
- Issue: #212
- Related: [PRODUCT.md](../PRODUCT.md) §4 / §12.4, [DESIGN.md](../../DESIGN.md), specs [0003](0003-approvals-and-safety.md)·[0004](0004-memory-and-profile.md)·[0005](0005-background-runs.md)·[0018](0018-bot-first-conversations.md), OpenClaw docs (memory, agent workspace, memory search, dreaming, compaction)
- Updated 2026-11-22 for Maru Server (ADR 0013, spec 0027): Gateway mechanisms in this spec are replaced as noted in each section.

## Decisions

Owner request for #212 (2026-11-17). Patterns come from public memory-settings UIs (per-type tabs, retention, history/undo) and from workspace-vs-chat practice (brief / decisions / results as files). Maru stays generic and open source; product names in Sources are references only.

| # | Topic | Decision |
| --- | --- | --- |
| a | Scope | Memory, work files, and artifacts are **per bot** (per bot folder on Maru Server, spec 0027 §3.1). Account-wide tools/skills stay as in [0018](0018-bot-first-conversations.md). |
| b | Layout | Each bot folder gains a typed folder map under `memory/`, `work/`, `artifacts/`, and `shared/` (see Design). The mapping renames the legacy files into this layout rather than replacing their contents. |
| c | File mapping | Profile ↔ `profile.md` (shared, outside the bot folders); Facts ↔ `memory/facts.md`; Episodic ↔ `memory/episodic/YYYY-MM-DD.md`. The subfolders (`memory/sites/…`, `work/`, `artifacts/`, `shared/`) are the layout spec 0027 §3.1 creates. |
| d | Migration | Non-destructive. Legacy `USER.md` / `MEMORY.md` / `memory/*.md` stay readable. Maru adds pointers, copies under the new layout, and a one-line `history.log` entry. Never delete the legacy file during migration. |
| e | Per-turn loading | Inject only Profile + Facts + the active task's `brief.md` / `decisions.md`, under a ~20 000 character budget. Warn (do not silently truncate). Episodic, sites, old results, logs, and cache stay on-demand through the bot's `read` and `search` tools (spec 0027 §2.2). |
| f | Settings UI | Settings → **Memory** (per bot): one tab per type, plus History. Delete item / delete all of type (typed confirmation; code needs an explicit choice), Export, episodic retention (`never` / `30` / `90` days). |
| g | Cleanup | Background: once a day (~04:00 local) plus a cheap size check on write. Cache / logs / episodic retention only. Never auto-delete durable memory (except episodic retention), `work/`, or `artifacts/code/`. Thresholds live in Settings. |
| h | Speaks up | Once per case, the bot surfaces a system event with action buttons (contradiction, unsaved fact, budget pressure, cleanup needs approval, new site working path). |
| i | Ship order | Four stacked PRs (below). This PR is docs only. |

## Goal

Split each bot's memory and artifacts into typed folders the user can inspect and control, keep the legacy memory files working through the non-destructive import, bound per-turn prompt cost, and let the bot ask before destructive or lossy choices.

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
| Folder layout + legacy file mapping + non-destructive migration plan | Dreaming as a routine (dropped from the migration; spec 0027 §1 item 30) |
| Per-turn loading budget + warning rules | Per-install injection limits |
| Settings → Memory UX contract + History/undo rules | Merging memories across bots |
| Background cleanup policy + speaks-up event kinds | Auto-deleting `work/` or `artifacts/code/` |
| File access through `bot.files.*` and `profile.*` (spec 0027 §1 items 27–29) | Copying or patching OpenClaw |

## Design

### Folder layout (per bot folder)

`profile.md` (soft cap ~4 KB) is shared and sits at the data directory root, outside every bot folder (spec 0027 §3.1); the rest is per bot.

```text
memory/
  facts.md            # durable facts / decisions (~12 KB soft cap) — was MEMORY.md
  superseded.md       # items Maru retired (spec 0062); never loaded into the prompt
  episodic/YYYY-MM-DD.md
  sites/<domain-or-tool>.md
  imported/<source>/… # durable import (spec 0041); never loaded into the prompt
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

Maru Server builds the prompt for every turn from the bot's instructions file, the shared `profile.md`, and the bot's facts, applying the budget below (spec 0027 §2.2). Compaction stays a server concern in the same loop (spec 0027 §1 item 24); this spec does not change compaction policy. Dreaming is dropped from the migration (spec 0027 §1 item 30).

`memory/imported/` holds memory and instruction files copied from another tool (spec 0041). It is durable: cleanup never removes it. It is not part of the injected set, so a turn does not load it into the prompt. The bot reads a file from it with its file tools when it needs to.

### File mapping and migration

| Maru type | Legacy path | Target path | Migration |
| --- | --- | --- | --- |
| Profile | `USER.md` | `profile.md` (shared) | Read the legacy file during import, write `profile.md` through `profile.write`; leave `USER.md` in place. |
| Facts | `MEMORY.md` | `memory/facts.md` | Read the legacy file during import, write the target through `bot.files.write`; leave `MEMORY.md` in place. |
| Episodic | `memory/YYYY-MM-DD.md` | `memory/episodic/YYYY-MM-DD.md` | Read legacy flat daily files. Write new days to the target path. |
| Site memory | (none) | `memory/sites/<id>.md` | Create on first save. |
| Work files | (none; suggested in 0018) | `work/<task>/…` | Create on long-run completion. |
| Artifacts | (session media) | `artifacts/{code,logs,cache}/` | Create on first write; media stays under `media/` (spec 0027 §2.8). |
| History | (none) | `memory/history.log` | Append Maru-side mutations; keep a redacted local mirror under Electron userData for UI undo. |
| Shared | (none) | `shared/` | Handoffs between bots. |
| Imported | Claude Code, Codex, or Grok Bot | `memory/imported/<source>/` | Copy during import (spec 0041). Do not merge into Facts or Profile. |

Migration is idempotent and non-destructive: never delete or empty a legacy file as part of laying out folders.

### Per-turn loading budget

| Always considered for injection | On demand (`read` / `search` tools, spec 0027 §2.2) |
| --- | --- |
| Profile (`profile.md`) | Episodic days |
| Facts (`memory/facts.md`) | Site memory |
| Active task `brief.md` + `decisions.md` when a task is active | Old results, logs, cache, shared handoffs |

Budget: **~20 000 characters** across the injected set (`profile.md` keeps its separate ~4 000 cap). Soft caps: Profile ~4 KB, Facts ~12 KB.

When content would exceed the budget:

1. Do **not** silently truncate in Maru's loading helper.
2. Emit a warning to the Settings → Memory surface and a speaks-up system event when usage crosses **80%** or Facts would be cut.
3. Prefer dropping oldest active-task decisions lines only after the user confirms "Move to episodic" (or equivalent).

Maru Server truncates the composed prompt itself and reports what was cut (spec 0027 §2.2); the files on disk stay intact.

### Server methods Maru uses

Spec 0027 §2.4 and §1 items 27–29:

| Action | Method | Notes |
| --- | --- | --- |
| List files in a bot folder | `bot.files.list` | Takes the folder (`memory/episodic`, `work`, `artifacts/code`, …) |
| Read one file | `bot.files.read` | |
| Write / overwrite one file | `bot.files.write` | Compare-and-swap on `baseModifiedAt` |
| Delete one file | `bot.files.delete` | Unlinks the file |
| Read the shared profile | `profile.read` | `profile.md`, outside every bot folder |
| Write the shared profile | `profile.write` | Clearing writes it empty |

The `maru` commands are `maru bot file ls / read / write / rm` and `maru profile read / write` (spec 0027 §2.1). Media is stored once by content hash under `media/` with a row (spec 0027 §2.8); it is not a bot folder. Conflict detection keeps using `baseModifiedAt` as in [0004](0004-memory-and-profile.md).

### Settings → Memory (per bot)

Settings gains a **Memory** section. The user picks a bot, then tabs:

| Tab | Shows | Actions |
| --- | --- | --- |
| Profile | `profile.md` (shared) | View / Edit / Export / Delete (clear with typed confirm) |
| Facts | `memory/facts.md` | Same |
| Episodic | Daily files | View / Delete item / Delete all / Export / Retention (`never`·`30`·`90`) |
| Site memory | `memory/sites/*` when available | View / Edit / Delete / Export |
| Work files | `work/**` when available | View / Delete item / Export (no auto-clean) |
| Artifacts: Code | `artifacts/code/**` | View / Delete item / Delete all (explicit choice) / Export |
| Artifacts: Logs | `artifacts/logs/**` | View / Delete / Export; cleanup thresholds |
| Artifacts: Cache | `artifacts/cache/**` | View / Delete / Export; cleanup thresholds |
| History | `history.log` (+ local mirror) | List changes; **Undo** when prior bytes are retained |

Delete-all requires typing the type name (and for Code, an extra explicit acknowledgment). Export downloads Markdown (or a zip of several files) on the client; contents never enter the git repo.

Settings → Memory is the control surface for Profile / Facts / recent episodic. The window has no right-rail memory editor.

### Maru Server bots

A Maru Server bot (spec 0027, task 1.11d) uses the same Settings → Memory editor. The desktop picks the backend by the bot's kind:

| Type | Maru Server source |
| --- | --- |
| Profile | The shared `profile.md` through `profile.read` / `profile.write`. One file for every server bot; it sits outside the bot folders |
| Facts | `memory/facts.md` through `bot.files.read` / `bot.files.write` |
| Episodic, Site memory, Work files, Artifacts, Shared | `bot.files.list` with the folder (`memory/episodic`, `memory/sites`, `work`, `artifacts/code`, …) |
| History | The local mirror only |

`modifiedAt` is the compare-and-swap stamp: a save sends it as `baseModifiedAt`, and a `conflict` reloads the newer copy. Delete unlinks the file with `bot.files.delete`; clearing the shared profile writes it empty. A failed save keeps the edited text and shows the server's reason in place. There is nothing to migrate, so the migration row is hidden.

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
| Memory (Profile/Facts/sites), `memory/imported/`, `work/`, `artifacts/code/` | **Never** auto-delete |

Each run appends one line to `history.log` (or the local mirror). Thresholds are editable under Settings → Memory (and mirrored in cleanup settings storage). If cleanup would need protected paths or a bot exceeds **2 GB**, Maru asks via speaks-up instead of deleting.

Scheduler placement: one internal daily job on Maru Server, not a routine (spec 0027 §2.5), which runs memory cleanup at 04:00 local with the app closed. The on-write size check stays a cheap check inside the daemon.

### Bot speaks up (system events)

Shown once per case in that bot's conversation as a system event row with action buttons (extends [0018](0018-bot-first-conversations.md) system events / #206 rows):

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
| 1 (this PR) | Spec 0020 + 0004 update + file-access gaps | `main` |
| 2 | Folder mapping helpers (`shared/memory-layout.ts`), non-destructive migration, per-turn budget + warnings, `bot.files.list / read / write / delete` and `profile.read / write` (spec 0027 §2.4) | phase 1 |
| 3 | Settings → Memory page (tabs, delete, export, retention, History/undo) + DESIGN.md | phase 2 |
| 4 | Background cleanup scheduler + speaks-up events with action buttons | phase 3 |

## File-access gaps

The Gateway gaps this spec tracked are closed by Maru Server (spec 0027 §1 item 27): `bot.files.list / read / write / delete` reach any path inside the bot folder, so phases 2–4 have no upstream blocker. Media is not a bot folder: it is stored once by content hash under `media/` with a row (spec 0027 §2.8), and unreferenced media is removed by the daily job.

## Security and approvals

- Writes and deletes run as the paired device, the owner, and follow [0003](0003-approvals-and-safety.md) confirmation + audit.
- Typed confirmation for delete-all; extra acknowledgment for Code.
- No secrets, tokens, or personal note contents in the repo, tests, or PR text. Fixtures stay synthetic (`test-box`, `Test Person`, `example.com`).
- Export stays on the user's machine; Maru does not upload memory files.

## Test plan

Docs PR (#212 phase 1):

- `npm run check` on the branch (includes markdownlint).
- Spec states the Maru Server file layout and the non-destructive import without copying private data.
- The file-access section names the methods that replace the Gateway gaps.

Implementation (later phases):

- Phase 2: mapping helpers round-trip legacy names; migration leaves originals; budget helper warns at 80% and refuses silent truncate; IPC covers list/read/write/delete-by-type through `bot.files.*` and `profile.*`; a missing method surfaces as an error in the API result.
- Phase 3: Settings Memory tabs render fake snapshots; typed delete-all; export; retention persistence; History undo restores prior content when retained.
- Phase 4: cleanup dry-run respects never-touch rules; scheduler fires daily + on-write; speaks-up events expose actions once per case.

## Open questions

1. Whether `shared/` handoffs use a tiny manifest format owned by Maru or an upstream convention.
2. Whether History undo keeps prior blobs only for Maru-authored edits, or also snapshots changes the import rewrote.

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
