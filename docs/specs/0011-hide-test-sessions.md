# 0011. Hide test sessions in the session list

- Status: accepted (with first implementation)
- Milestone: M1 (Grok Bot 대체)
- Issue: #91
- Related: [DESIGN.md](../../DESIGN.md), spec [0001](0001-assistant-panel.md), [0002](0002-routines-and-briefings.md)

## Goal

Keep automation and test sessions out of the sidebar Recent list by default, with a persisted toggle to show them when needed. The open chat stays visible even when it would otherwise be hidden.

## User stories

- I open the panel and do not see Gateway test keys or cron run sessions mixed into Recent.
- I turn on **Show test sessions** from the Recent section menu; those sessions appear, and the choice survives a restart.
- I am already in a test session with the toggle off; that row stays in Recent so I can find my way back.

## Scope

| In | Out |
| --- | --- |
| Pure key filter for `:maru-test-`, `:maru-brief-test`, and `:cron:` | Filtering Briefings, the command palette, or the title-bar chat switcher |
| Sidebar Recent list only | Deleting or archiving test sessions on the Gateway |
| `localStorage` toggle, default off | New npm dependencies |
| Open session always kept in the filtered list | Changing agent unread counts |

`:cron:` keys are already treated as briefing sessions for Briefings ([0002](0002-routines-and-briefings.md)); the filter still matches them so any non-briefing path that reuses it stays consistent.

## Design

### Filter

`isTestSessionKey(key)` is true when the session key contains any of:

- `:maru-test-`
- `:maru-brief-test`
- `:cron:`

`filterSessionList(sessions, { showTestSessions, openSessionKey })` returns all sessions when `showTestSessions` is true; otherwise it drops test keys except `openSessionKey`.

### Persistence

| Key | Values | Default |
| --- | --- | --- |
| `maru.show-test-sessions` | `1` / `0` | off (`0` / missing) |

Invalid or unavailable storage falls back to off.

### UI

The Recent section header has a small overflow menu (Radix `DropdownMenu`) with a checkbox item **Show test sessions**. The section still renders when every Recent row is filtered out, so the menu stays reachable. Collapsible **Hidden** (rows past the first eight) is unchanged and applies after this filter.

## Test plan

- Marker coverage for each substring; normal `agent:<id>:maru-<…>` chat keys stay visible.
- With the toggle off, test keys are removed; the open key remains.
- With the toggle on, the list is unchanged.
- Load/save of `maru.show-test-sessions` defaults to false and round-trips true/false.

## Open questions

None for M1.
