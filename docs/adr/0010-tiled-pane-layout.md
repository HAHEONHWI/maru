# 0010. Tiled pane layout

- Status: accepted (with spec 0013)
- Date: 2026-11-16
- Issue: #113
- Related: spec [0013](../specs/0013-m2-workspace-shell.md), ADR [0004](0004-assistant-panel-renderer-dependencies.md), ADR [0005](0005-terminal-engine-and-run-attach.md)

## Context

M2 splits the Desktop center column into tiled panes: chat, terminal, run, and browser. Any pane can pop out into its own window and dock back (spec 0013). PRODUCT.md §6 and §8 named flexlayout-react because the Workspace reference repository uses it. DESIGN.md and AGENTS.md say components are built on Radix with Maru's own CSS, and a dependency is added only for a proven part that is hard to build well. The layout engine also fixes the shape of the saved layout, which restore (#116, #117) builds on.

What spec 0013 needs:

- Splits in rows and columns with draggable separators.
- One thing per pane, a one-line header with hover-only icons, no tab strips, no docking borders.
- Pop out one pane to its own window, on any monitor, and dock it back. Restore those windows after a restart.
- Keyboard split, focus, move, maximize, pop out, and close.
- Live content (terminals, `<webview>` guests) that survives tree changes inside a window without reloading.

## Options

| Option | License | Fit | Cost |
| --- | --- | --- | --- |
| flexlayout-react | MIT | Tabsets, borders, its own JSON model. Has popouts: it opens a child window with `window.open` and renders the tab into it through a React portal, so React state stays mounted. | Most of it is UI we would hide (tab strips, borders, its theme CSS). The popout shares the main renderer's thread, so a busy main window stalls a terminal on another monitor. Code inside the popout must target the child window's `document`: Radix portals default to the main `document.body`, so menus and tooltips would open in the wrong window unless every one gets a container, and ghostty-web 0.4.0 was not checked for this. A `<webview>` moved into another document reattaches and reloads anyway, so the browser pane gains nothing. In Electron the child window also needs `setWindowOpenHandler` to allow it, which today denies all windows. Save format follows the library's versions. |
| dockview | MIT | Docking groups with tabs, no runtime dependencies. Has popout groups through `window.open`, same model as flexlayout. | Same `document`, thread, and webview issues as flexlayout, and the same mismatch: built around tabbed groups and its own chrome. |
| react-mosaic | Apache-2.0 | Binary split tree, close to the tiling we need. | No popout. Pulls in react-dnd and ships Blueprint-flavored default styles to override; binary-only nodes make three-way even splits awkward. |
| react-resizable-panels | MIT | Splitters only. | Covers the separator, which Maru already has (panel resize handle, spec 0009). No tree, focus, persistence, or popout. |
| Own split tree, pop-out as a real window | — | Exactly the mock: rows, columns, leaves; our header, separator, and keyboard model. A popped-out pane is a normal `BrowserWindow` that main creates with the same renderer, preload, and CSP. | We write the tree operations, drop zones, window bookkeeping, guest registry, and tests. Popping out remounts the pane, so it relies on reattach (below). |

The libraries' only strong argument is popouts that keep components mounted. Maru does not need that. Terminals and runs live in tmux and reattach (ADR 0005). A chat reloads its session from the Gateway. A browser page reloads its URL in the shared partition, so logins hold; only its back and forward history is lost, and a webview would reload under the library popouts too. The same reattach path is needed for restore after a restart, so pop-out reuses it instead of adding a second way for a pane to move.

## Decision

1. **Own split tree, no layout dependency.** The renderer keeps the main window's layout as a tree of `split` nodes (`direction: "row" | "column"`, `children`, `sizes` as fractions summing to 1) and `pane` leaves (`id`, `kind`, `ref`). Pane id, content ref (session key, terminal id, run id, URL), and Electron's `webContentsId` are separate; none is derived from another. Tree operations are pure functions with unit tests. The separator reuses the existing panel resize handle with both orientations. Header, focus, and keyboard follow DESIGN.md and Radix where a primitive applies (Tooltip, DropdownMenu).
2. **Panes stay mounted inside a window.** Pane content renders in a flat keyed list and is placed into the tree's slots, so splitting or moving a pane does not remount its terminal. Browser guests live in a registry keyed by pane id and are moved between slot containers, never recreated by a React remount; closing the pane destroys the guest.
3. **Pop-out is a separate window that main owns.** Main creates a `BrowserWindow` per popped-out pane, loading the renderer with that window's id. Each window has its own renderer process. The pane remounts there and reattaches through the same path as restore; a run always arrives watching, and a browser pane loads its current URL and zoom in the shared partition. `setWindowOpenHandler` keeps denying renderer-opened windows. Dock back destroys the window and inserts the pane into the main tree.
4. **One browser partition, configured in main.** All browser guests in every window use `persist:maru-browser`. Main sets a Chrome-consistent user agent and matching client-hint headers, installs a trusted Chrome-compat preload, and wires permission and download handlers at startup before any guest loads. In `will-attach-webview` it forces the partition, strips any renderer-supplied preload (then installs Maru's), and turns Node off. Main relays app shortcuts from a focused guest to its host window. Browser history lives in main as `browser-history.json`.
5. **State lives in main.** Main owns `workspace-layout.json` in the app's user data folder, next to `agent-appearance.json`. It holds the main window's tree, focused and maximized pane, per-pane zoom for browser panes, and a list of popped-out windows (`id`, `pane`, `bounds`, `displayId`). Renderers read their part at start and send changes through the typed preload bridge, debounced per window; main merges them and writes atomically (temp file, then rename). It is not kept in `localStorage`, because several windows write it and restore needs main-side data (tmux targets, locations, displays).
6. **Versioned shape.** The file has a top-level integer `version`, starting at 1 with popped-out windows included. Any change to the shape bumps it and ships a migration from every older version, with a test fixture for each. If the file is unreadable, fails validation, or has a newer version than the app knows, Maru starts with the default layout, renames the file to `workspace-layout.v<version>.bak.json` (or `.invalid.json`), and logs why. It never overwrites a newer file in place.
7. **flexlayout-react stays a reference only.** PRODUCT.md §6 names this ADR instead of flexlayout. §8 keeps listing the Workspace repository's shell as a design reference.

## Workspace reference

The Workspace repository (`lkh0310kr/workspace`, read at `fdbc5a9`: `docs/architecture/03-workspace-and-layout.md`, `06-browser-embeds.md` and their linked docs, `apps/workspace-app/src/renderer/src/browser*.ts`, `browser/`) informed points 1, 2, 4, and 5. Adopted: main owning the saved layout behind IPC, separate pane/content/guest ids, a guest registry that moves guests instead of recreating them, one `persist:` partition set up in main with a Chrome user agent before first load, guest pointer passthrough during drags, guest crash recovery, shortcut relay from guests, and the address normalization and suggestion ranking described in spec 0013. Not adopted: flexlayout-react and tab chips, a single module-wide save timer, auto-allowed notifications and pointer lock, and history in `localStorage`. The full list is in spec 0013.

No code is copied. The implementing PR adds a note to `docs/PROVENANCE.md` like the existing one for the run viewer. Its address-suggestion module says it is a port of another project, so any later copy of it needs that project's license checked and recorded as well.

## Consequences

- No new dependency, so the implementing PRs (#114, #115, #116, #119) do not change `THIRD_PARTY_NOTICES.md`. If a later PR copies tree, drag, window, or browser code from the Workspace repository or another project, it records the source in `docs/PROVENANCE.md` and the license in `THIRD_PARTY_NOTICES.md` section (b) in the same PR.
- `webviewTag` is turned on for the app's windows. The `will-attach-webview` checks above are what keep that safe and need tests.
- We own drag-and-drop between panes. M2 ships edge drop zones on pane headers only. Dragging a pane out of the window to pop it out is not in M2; the header button, shortcut, and palette do it.
- Each popped-out window costs one renderer process and each browser pane one guest process; #123 measures them.
- Popping out remounts the pane: a terminal redraws from tmux, any text selection is lost, and a browser page reloads without its back and forward history.
- A popped-out window holds one pane. Splits inside it would need a tree per window; the file shape allows it later under a version bump.
- If pane needs grow toward docking (tab groups, floating panels inside the window), revisit this ADR rather than growing the own tree into a docking framework.
