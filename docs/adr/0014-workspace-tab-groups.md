# 0014. Tab groups in the workspace layout

- Status: accepted
- Date: 2026-11-20
- Related: ADR [0010](0010-tiled-pane-layout.md), spec [0013](../specs/0013-m2-workspace-shell.md)

## Context

ADR 0010 chose an own split tree with one thing per pane and no tab strips, and said to revisit it if panes grow toward docking. The maintainer now wants browser-style tabs beside the chat: new terminals, runs, links, and ⌘T should open as tabs in one tabbed area instead of adding a pane or a window each time. Tabs must switch by click and keyboard, move out to their own pane or window, move back in, and survive a restart. Tiled panes, pop-out windows, and restore must keep working, and existing `workspace-layout.json` files must still load.

## Options

| Option | Fit | Cost |
| --- | --- | --- |
| A `tabs` leaf node in the split tree: an ordered list of pane leaves and an active id | Tabs are a third leaf kind next to `pane`; splits, neighbors, and restore treat the group as one leaf. Pane ids, refs, and pop-outs stay as they are. | Tree helpers learn one more node kind. |
| A `tabs` field on `pane` (one pane holds several refs) | Smallest shape change. | A tab would have no pane id of its own, so per-pane state (browser guest, zoom, terminal host, close confirmation, pop-out) would need a second id scheme. |
| A docking library (flexlayout-react, dockview) | Tabsets built in. | Rejected in ADR 0010 for the same reasons, and it would replace the tree and pop-out model. |

## Decision

1. **A `tabs` leaf.** `LayoutNode` becomes `pane | split | tabs`. A `tabs` node has `id`, `tabs` (one or more `pane` nodes, never nested groups), and `activeId` (one of its tabs). Every tab keeps its own pane id, so guests, zoom, terminal hosts, close requests, and pop-out work per tab without change.
2. **Tree rules.** Listing and finding panes include every tab. Spatial neighbors use the active tab. Splitting a tab splits around its whole group. Closing the active tab activates its right neighbor, else its left one; closing the last tab removes the group and collapses the split as for a pane. Focusing a pane activates it in its group. Pure functions cover add, activate, reorder, detach to a split, move into a group, and wrap a pane in a group.
3. **One default group.** New tabs go to the group that holds the focused pane, else the first group in the tree, else a new group split to the right of the focused pane.
4. **Version 2.** `workspace-layout.json` moves to `version: 2`, whose tree may hold `tabs` nodes. A version 1 file is valid version 2 content, so the migration only changes the version number; old layouts are never turned into tab groups. Validation also rejects duplicate node ids. Popped-out windows still hold one `pane`, so pop-out restore is unchanged. An older Maru that reads a version 2 file keeps it as `workspace-layout.v2.bak.json` and starts with the default layout, as ADR 0010 already specifies.
5. **Docking target.** The pop-out `dock` call takes a target, `split` (as before) or `tabs`, so a window can merge back into the tab group.

## Consequences

- No new dependency.
- Inactive tabs stay mounted and suspended, like a concealed sibling of a maximized pane, so switching tabs never reloads a page or redraws a terminal from tmux.
- ⌘1–⌘9 move from bots to tabs; bots take ⌘⌥1–⌘⌥8 (spec 0013, Focus and keyboard).
- Drag gestures for tabs build on the store actions in a follow-up; the strip exposes `role=tablist`, `role=tab`, `aria-selected`, and `data-tab-id` for it.
