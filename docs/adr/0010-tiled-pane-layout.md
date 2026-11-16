# 0010. Tiled pane layout

- Status: accepted (with spec 0013)
- Date: 2026-11-16
- Issue: #113
- Related: spec [0013](../specs/0013-m2-workspace-shell.md), ADR [0004](0004-assistant-panel-renderer-dependencies.md), ADR [0005](0005-terminal-engine-and-run-attach.md)

## Context

M2 splits the Desktop center column into tiled panes (spec 0013). PRODUCT.md §6 and §8 name flexlayout-react because the Workspace reference repository uses it. DESIGN.md and AGENTS.md say components are built on Radix with Maru's own CSS, and a dependency is added only for a proven part that is hard to build well. The layout engine also fixes the shape of the saved layout, which restore (#116, #117) and named layouts (#118) build on.

What the accepted mock needs:

- Splits in rows and columns with draggable separators.
- One thing per pane, a one-line header with hover-only icons, no tab strips, no docking borders, no floating windows.
- Keyboard split, focus, move, maximize, and close.
- Panes that keep live content mounted (terminals, `<webview>`) while the tree changes around them.

## Options

| Option | License | Fit | Cost |
| --- | --- | --- | --- |
| flexlayout-react | MIT | Tabsets, borders, popouts, its own JSON model and save format. | Most of it is UI we would hide: tab strips, borders, its theme CSS. Pane DOM is owned by the library, which makes keeping terminals and webviews mounted across moves harder to control. Save format follows the library's versions. |
| dockview | MIT | Docking groups with tabs, no runtime dependencies, good API. | Same mismatch: built around tabbed groups and its own chrome. Large surface for what we use. |
| react-mosaic | Apache-2.0 | Binary split tree, close to what we need. | Pulls in react-dnd and ships Blueprint-flavored default styles to override; binary-only nodes make three-way even splits awkward. |
| react-resizable-panels | MIT | Splitters only. | Would cover the separator, which Maru already has (panel resize handle, spec 0009). Does not cover the tree, focus, or persistence. |
| Own split tree | — | Exactly the mock: rows, columns, leaves; our header, separator, and keyboard model. | We write the tree operations, drag drop zones, and tests. Estimated a few hundred lines plus tests. |

## Decision

1. **Own split tree, no layout dependency.** The renderer keeps the layout as a tree of `split` nodes (`direction: "row" | "column"`, `children`, `sizes` as fractions summing to 1) and `pane` leaves (`id`, `kind`, `ref`). Tree operations are pure functions with unit tests. The separator reuses the existing panel resize handle with both orientations. Header, focus, and keyboard follow DESIGN.md and Radix where a primitive applies (Tooltip, DropdownMenu).
2. **Panes stay mounted.** Pane content renders in a flat keyed list and is placed into the tree's slots, so splitting or moving a pane does not remount its terminal or webview.
3. **State lives in main.** The main process owns `workspace-layout.json` in the app's user data folder, next to `agent-appearance.json`. The renderer reads it once at start and sends changes through the typed preload bridge; main writes them debounced and atomically (temp file, then rename). It is not kept in `localStorage`, because restore needs main-side data (tmux targets, locations) and named layouts will later share the file.
4. **Versioned shape.** The file has a top-level integer `version`, starting at 1. Any change to the shape bumps it and ships a migration from every older version, with a test fixture for each. If the file is unreadable, fails validation, or has a newer version than the app knows, Maru starts with the default layout, renames the file to `workspace-layout.v<version>.bak.json` (or `.invalid.json`), and logs why. It never overwrites a newer file in place.
5. **flexlayout-react stays a reference only.** PRODUCT.md §6 is updated to name this ADR instead of flexlayout. §8 keeps listing the Workspace repository's shell as a design reference.

## Consequences

- No new dependency, so the implementing PRs (#114, #115, #116) do not change `THIRD_PARTY_NOTICES.md`. If a later PR copies tree or drag code from the Workspace repository or another project, it records the source in `docs/PROVENANCE.md` and the license in `THIRD_PARTY_NOTICES.md` section (b) in the same PR.
- We own drag-and-drop between panes. M2 ships edge drop zones on pane headers only; tabbed groups and pop-out are out of scope (spec 0013).
- If pane needs grow toward docking (tab groups, floating windows), revisit this ADR rather than growing the own tree into a docking framework.
- Named layouts (#118) add a `layouts` map to the same file under a version bump.
