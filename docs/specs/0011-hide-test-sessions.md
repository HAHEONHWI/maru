# 0011. Hide test sessions in the session list

- Status: retired. Narrowed by [0018](0018-agent-first-conversations.md) for M2, then removed: the filter left with the Recent list, and the **Show test sessions** palette action and its `maru.show-test-sessions` key were removed later. The app deletes that key the first time settings load.
- Milestone: M1 (replacing the previous assistant setup); M2 roster in #192
- Issue: #91, #192
- Related: [DESIGN.md](../../DESIGN.md), spec [0001](0001-assistant-panel.md), [0002](0002-routines-and-briefings.md), [0018](0018-agent-first-conversations.md)

## Goal

Keep automation and test sessions out of human-facing session lists by default, with a persisted toggle to show them when needed. The open chat stays visible even when it would otherwise be hidden.

M2 ([0018](0018-agent-first-conversations.md)): the sidebar is a **bot roster** with one conversation per bot (`agent:<id>:main`). There is no Previous chats / Recent list. This filter still applies anywhere a session list remains (command palette, diagnostics, "Show test sessions" surfaces). Older Maru chat keys are hidden entirely by 0018, not only when they match the markers below.

## User stories

- I open the panel and do not see Gateway test keys or cron run sessions mixed into session lists.
- I turn on **Show test sessions** from the list menu (M1: Recent section; M2: palette / settings or the residual session menu); those sessions appear, and the choice survives a restart.
- I am already in a test session with the toggle off; that row stays so I can find my way back.
- After 0018, I pick bots from the roster and never browse a stack of previous Maru chats.

## Scope

| In | Out |
| --- | --- |
| Pure key filter for `:maru-test-`, `:maru-brief-test`, and `:cron:` | Filtering the M2 bot roster itself (roster lists bots, not sessions) |
| M1: Sidebar Recent list; M2: any residual session list / palette chat group | Deleting or archiving test sessions on the Gateway |
| `localStorage` toggle, default off | New npm dependencies |
| Open session always kept in the filtered list | Changing agent unread counts |
| Coordination with 0018 hiding of non-`main` Maru chats | Replacing 0018's one-conversation model |

`:cron:` keys are already treated as briefing sessions for Briefings ([0002](0002-routines-and-briefings.md)); the filter still matches them so any non-briefing path that reuses it stays consistent. Under 0018, routine **results** surface as cards on `agent:<id>:main`; cron session keys remain filtered out of casual lists.

## Design

### Filter

`isTestSessionKey(key)` is true when the session key contains any of:

- `:maru-test-`
- `:maru-brief-test`
- `:cron:`

`filterSessionList(sessions, { showTestSessions, openSessionKey })` returns all sessions when `showTestSessions` is true; otherwise it drops test keys except `openSessionKey`.

M2 addition (implemented with 0018 phase 1): the primary chat UI binds `agent:<id>:main` only. Other historical `agent:<id>:maru-…` chat keys are omitted from the UI even when `showTestSessions` is on, unless a future diagnostics mode opts in (open question in 0018).

### Persistence

| Key | Values | Default |
| --- | --- | --- |
| `maru.show-test-sessions` | `1` / `0` | off (`0` / missing) |

Invalid or unavailable storage falls back to off.

### UI

**M1:** The Recent section header has a small overflow menu (Radix `DropdownMenu`) with a checkbox item **Show test sessions**. The section still renders when every Recent row is filtered out, so the menu stays reachable. Collapsible **Hidden** (rows past the first eight) is unchanged and applies after this filter.

**M2:** Recent goes away with the roster. Keep the same `localStorage` key; expose **Show test sessions** from Settings or the command palette (exact control in the phase 1 PR). DESIGN.md updates with that PR.

## Test plan

- Marker coverage for each substring; normal `agent:<id>:main` and `agent:<id>:maru-<…>` chat keys stay visible to the filter helper (0018 decides which keys the UI asks for).
- With the toggle off, test keys are removed; the open key remains.
- With the toggle on, the list is unchanged for marker filtering.
- Load/save of `maru.show-test-sessions` defaults to false and round-trips true/false.
- After 0018 phase 1: roster has no Recent rows; opening a bot always uses `main`.

## Open questions

- None for M1.
- M2: whether a diagnostics "show all Gateway sessions" mode should exist beyond test markers (see 0018).
