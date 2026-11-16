# 0005. Terminal engine and run attach

- Status: accepted
- Date: 2026-11-15

## Context

Spec 0005 needs a live, interactive view of Claude Code runs that live in tmux windows. The same terminal must later serve the M2 terminal pane. Maru UI is built from its own components on Radix. The Workspace reference repository uses xterm.js in the renderer and node-pty in the main process, with a detached pty daemon that keeps shells alive.

## Decision

1. **Engine:** `ghostty-web` (MIT, libghostty-vt compiled to WASM, xterm.js-compatible API), pinned to an exact version. `@xterm/xterm` is not used. This is the one approved exception to the "own components on Radix" rule. Toolbar, quick keys, dialogs, run list, and theming stay our own code on Radix and design tokens.
2. **PTY:** `node-pty`, pinned to an exact version, runs only in the Desktop main process. It uses N-API, so one native build serves Node and Electron.
3. **Session persistence:** tmux owns the sessions instead of a pty daemon. Main attaches with `tmux attach-session -f ignore-size` to a viewer session that links only the run's window, so a user's own attach is never resized and input cannot reach another run.
4. **Renderer CSP:** `script-src` allows `'wasm-unsafe-eval'` and `connect-src` allows `data:`, because ghostty-web ships its WASM inlined as a data URL.
5. **Clipboard:** copy and paste go through the typed preload bridge to Electron's `clipboard` in main. The app's deny-all permission handler stays unchanged.

## Consequences

- ghostty-web 0.4.0 has gaps we cover in our own code: Shift+Tab sends `\t` (we send `CSI Z`), there is no accessibility tree (we add an `aria-live` screen reader mode), and there is no search addon (we scan the buffer ourselves for Find). WebGL and serialize addons are still absent. Upgrades need the spike checks in spec 0005 re-run.
- Each terminal loads its own WASM instance. A shared instance stalled resizes for over ten seconds after a terminal with wide cells was freed.
- `node-pty` builds from source on Linux during `npm ci`, so CI needs a C++ toolchain. It is allowed in the root `allowScripts`.
- tmux copy mode belongs to the pane, so scrolling back in Maru also scrolls a user's own attach of that pane.
