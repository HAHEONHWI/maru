# Background runs in the renderer

This folder holds the live run viewer from spec 0005 and the terminals that sit next to it. `index.ts` exports the pieces.

- Every run and terminal has a location: this computer or a configured ssh host. A `SessionKey` (`run/<location>/<id>` or `term/<location>/<id>`) names it everywhere.
- `RunsSection` lists the runs from every location with a location badge, and `useRuns` polls `window.maru.runs.list()` while mounted. A location that could not be read shows its own problem.
- The Activity tab's unified list lives in `../assistant/ActivityRuns.tsx`: chat runs and background runs share one card. Background rows show a **Background** badge and an All / Background filter; opening a background run places it in a workspace pane. Empty Activity sections stay hidden.
- `RunsPanel` is the Runs tab: **New terminal** and **New run** (`LaunchDialogs`), the open terminals (`TerminalsSection`), then the runs. It uses the same `.rail-scroll` padding as Activity and Memory.
- `SessionTerminal` shows one session. `RunTerminal` wraps it for a run: a live run opens watching (read-only); **Take control** re-attaches it so you can type, use the quick keys, and stop. An ended run shows its `tty.log` tail read-only. `ShellTerminal` wraps it for a terminal, which opens in control and has **Close**.
- `WorkspacesSettings` is the Settings → Workspaces section (locations, default bot, notify-on-finish).
- When a run finishes, Desktop main sends one Gateway completion event to the owning bot session (spec 0005 / issue #151). The renderer only shows the `.reported` flag; it does not send the event.
- `useGhosttyTerminal`, `TerminalScreen`, and `TerminalTransport` are the terminal engine. They know nothing about runs; `sessionTransport` connects them to the bridge.

## Terminal engine

The engine renders with `ghostty-web` 0.4.0 on a canvas. A transport returns one of three results from `attach`:

- `live`: the engine sends keystrokes, resizes, and wheel scrolls to the transport.
- `log`: the engine writes the text once and turns input off.
- `error`: the engine shows the reason and offers **Reconnect**.

Colors and fonts come from the design tokens (`--surface-sunken`, `--text`, `--accent`, `--font-mono`, `--text-md`). The engine reads them again when `<html>` changes `data-theme`, `class`, or `style`, and rebuilds the terminal, because `ghostty-web` ignores theme changes after `open()`.

The engine works around these `ghostty-web` 0.4.0 problems:

- Shift+Tab sends a plain tab, so the engine sends `CSI Z` itself.
- Terminals that share one WASM instance can stall for more than 10 seconds on a resize after another terminal is disposed. Each terminal loads its own instance.
- The app's permission handler denies `navigator.clipboard`, so Ctrl+Shift+C (Cmd+C on macOS) and Ctrl+Shift+V go through the `copy` and `readClipboard` bridge calls.
- There is no search addon, so Find (Ctrl+F / ⌘F, or the toolbar button) scans the local buffer (including scrollback) in our own code, scrolls to the match, and selects it.

Under tmux the scrollback belongs to tmux, not to the terminal. The mouse wheel puts the pane in tmux copy mode. Scroll back to the bottom or press `q` to leave it. In a full-screen app such as `htop`, the wheel sends arrow keys instead.

## Accessibility gap

The canvas renderer has no accessibility tree. A screen reader cannot read the terminal grid, only the hidden input that `ghostty-web` labels "Terminal input". The viewer narrows the gap this way:

- The terminal container is a `role="group"` labelled "Terminal for run <name>".
- **Screen reader mode** in the toolbar adds an `aria-live="polite"` region. Every 500 ms at most, it announces the lines that appeared on screen, up to 10 at a time. A line that is already on screen is not announced again. Spinners and clocks that redraw a line can make it chatty, so the mode is off by default. While Find is open, the same region announces the match count instead.
- Every button has a label, and the quick keys have names such as "Send Up arrow".
- With `prefers-reduced-motion`, the cursor does not blink and scrolling is not animated.

A full fix needs a text mirror of the grid that a screen reader can browse. `ghostty-web` 0.4.0 does not provide one.
