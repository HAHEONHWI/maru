# 0027. Desktop performance: benchmark and the rules that keep it fast

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #332
- Related: `scripts/bench-desktop.mjs`, `Thread.tsx`, `stableItems.ts`, `progressiveRows.ts`, spec [0012](0012-lean-runtime-and-cleanup.md) (memory), spec [0020](0020-thread-stick-to-bottom.md)

## Goal

Maru stays responsive as conversations grow. Performance is measured by a script anyone can run, so a regression shows up as a number, not as a feeling.

## Benchmark

`npm run bench:desktop` builds `apps/desktop`, launches it in fake mode (`?fake=1`, synthetic data, no Gateway), and drives it over the Chrome DevTools Protocol. On Linux without a display it runs itself under `xvfb-run`.

| Option           | Meaning                                            |
| ---------------- | -------------------------------------------------- |
| `--runs <n>`     | Startup launches to take the median of (default 5) |
| `--messages <n>` | Size of the long thread (default 600)              |
| `--json <file>`  | Also write the raw numbers                         |
| `--skip-build`   | Use the existing `apps/desktop/out`                |
| `--startup-only` | Skip the long-thread part                          |
| `--server-only`  | Measure only the Maru Server bot                   |
| `--gateway-only` | Measure only the fake-mode Gateway bot             |

The same flows then run for a Maru Server bot (plan task 1.16d of spec [0027-maru-server](0027-maru-server-plan.md)), and both print side by side in a Gateway bot and a Server bot column. The bench starts `FakeMaruServer` (`apps/desktop/src/main/server/fake-server.ts`) in its own process and seeds two bots, one with the long thread made from the same text as fake mode (`fakeText.ts`). It launches the app without `?fake=1`, so the renderer uses the preload bridge, and pairs it the way a user does: `maruServer.pair` with a code from the fake, then `POST /pair`, `maru-server.json`, and a signed `hello`. The measured launches reuse that profile. Every event takes the shipped path: protocol client, `ServerAssistant`, IPC push, renderer store. When the bench's send arrives, the fake streams the same ~320-word reply as fake mode with `message.delta` events, one word per 45 ms, then the `message` row and the `done` turn. No Gateway listens, so the composer is disabled (it waits for a Gateway connection, also for a server bot), and the bench sends through `window.maru.assistant.send`, which takes the same IPC path as the composer's send. The `--json` file keeps the Gateway numbers at the top level and adds a `server` object with the same fields.

Every launch gets a throwaway `HOME` and user-data folder (`MARU_USER_DATA_DIR`) and a Gateway URL nothing listens on, so a run never reads real settings, `~/.openclaw`, or a real Gateway.

What it prints:

| Area        | Number                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Bundle      | JS and CSS that `index.html` loads before first paint, and all JS chunks                                 |
| Startup     | Renderer start, window shown (main-process uptime, also in the app log), chat interactive                |
| Long thread | First open, reopen (latest messages on screen, and whole thread mounted), DOM nodes                      |
| Streaming   | Main-thread time (script, layout, style) and slow frames while a ~320-word reply streams into the thread |
| Scroll      | Main-thread time and frame times for a scripted scroll through the thread                                |
| Idle        | Renderer main-thread time over 5 s with nothing happening                                                |
| Memory      | JS heap, and heap / DOM node / listener growth after 20 bot switches                                     |

The numbers depend on the machine. Compare runs on the same machine, before and after a change. `&fakeLong=<n>` on the fake-mode URL adds the long thread for manual checks.

## Rules

### A thread renders only what changed

- Thread rows are memoised. The timeline is rebuilt from the store on every change, so `stableItems.ts` gives a row the same object as before when its content is the same. A new row kind needs no extra work as long as its item holds plain data.
- A component inside a row never subscribes to the whole assistant state. It uses `useAssistantSelector` with a selector that returns a stable value.
- Thread-level context (`ThreadContext`) must stay stable while only the streamed draft changes. A value derived from the timeline, such as the artifact versions map, is computed from the stable list of bubble messages, not from the whole item list, which changes with every token. `Thread.streamRenders.test.tsx` checks that delivered bubbles do not re-render while the draft grows.

### A long thread opens with its newest rows

- Threads longer than 60 rows mount the newest 60 first (reaching back to the NEW divider when there is one) and the older rows in chunks between frames. Each chunk is sized to block the main thread for about 24 ms. A chunk waits while the user is scrolling, including when the viewport is already at the top of the mounted rows, and runs once the scroll has been idle briefly, unless the thread is following the bottom. `progressiveRows.ts` holds the chunk arithmetic, and `scrollAnchor.ts` holds the wait.
- The view does not move while older rows mount or when a row above the viewport changes height: a thread that follows the bottom stays there, and any other position keeps the row under the pointer where it was (the row at the middle of the viewport when nothing is pointing), including when `scrollTop` moved between the measurement and the correction. Holding that row measures that one row, so off-screen rows skipped with `content-visibility` stay skipped.
- Anything that needs an older row mounts the rest at once: jumping to a quoted message, Home, and Arrow Up on the first mounted row.
- After the last chunk the DOM is the same as mounting everything in one go.

### Off-screen rows skip layout and paint

- Message rows above the newest 24 use `content-visibility: auto` with an estimated size. A streamed token then lays out the visible rows, not the whole thread.
- The newest rows stay ordinary boxes, because the thread opens and follows at its bottom and those sizes must be exact.
- `overflow-clip-margin` keeps focus rings from being cut at a row's edge.

### Heavy code loads when it is used

- The Ghostty WASM module compiles once when the window opens. Each terminal still gets its own instance, because ghostty-web 0.4.0 stalls a shared instance after a terminal that held wide or emoji cells is freed. `node-pty` loads with the first terminal.
- Markdown and its highlighter load with the first message. One highlighter instance is shared by every message.
- The document editor (CodeMirror, Lezer, the Yjs bindings, and the artifact pane styles) loads with the first artifact pane. The in-memory documents fake still loads Yjs at startup because `getDocumentsApi` is synchronous.
- The renderer bundle is minified.

## Measurements

Linux x64 container under Xvfb (software rendering), Electron 45, 600-message thread, medians. Before is the commit that adds the benchmark, with the terminal engine still in the startup chunk.

| Measure                                           | Before            | After                       |
| ------------------------------------------------- | ----------------- | --------------------------- |
| Startup JS (all JS chunks)                        | 2219 kB (3305 kB) | 700 kB (1752 kB)            |
| Chat interactive, from process launch             | 770 ms            | 718 ms                      |
| Open the long thread at startup                   | 2973 ms           | 452 ms                      |
| Reopen the long thread: latest messages on screen | 2898 ms           | 291 ms                      |
| Reopen the long thread: every row mounted         | 2969 ms           | 3380 ms (in the background) |
| Streamed reply: main-thread time                  | 183.1 s           | 16.2 s                      |
| Streamed reply: script / layout                   | 169.2 s / 7.6 s   | 8.9 s / 2.2 s               |
| Streamed reply: frames slower than 34 ms          | 444 of 447        | 2 of 1246                   |
| Scripted scroll: worst frame                      | 383 ms            | 33 ms                       |
| Heap growth after 20 bot switches                 | 0.6 MB            | -7.5 MB                     |

Mounting every row takes a little longer in total than before because it now yields to the user between chunks. Renderer time while idle (about 350 ms per 5 s, before and after) is the three spinners of the fake data's running Workers under software rendering, not script.

### Server bot beside the Gateway bot

`npm run bench:desktop` on the same Linux x64 container under Xvfb, 5 startup launches, 600-message thread, medians, 2026-11-20:

| Measure                                           | Gateway bot (fake mode) | Server bot (fake Maru Server) |
| ------------------------------------------------- | ----------------------- | ----------------------------- |
| Chat interactive, from process launch             | 805 ms                  | 537 ms                        |
| Window shown (main-process uptime)                | 282 ms                  | 303 ms                        |
| Message rows in the DOM after open                | 610                     | 50                            |
| Open the long thread at startup                   | 519 ms                  | 339 ms                        |
| Reopen the long thread: latest messages on screen | 300 ms                  | 166 ms                        |
| Reopen the long thread: every row mounted         | 3913 ms                 | 213 ms                        |
| Streamed reply: main-thread time                  | 16.7 s                  | 10.8 s                        |
| Streamed reply: frames slower than 34 ms          | 3 of 1230               | 2 of 1285                     |
| Scripted scroll: worst frame                      | 50 ms                   | 167 ms                        |
| Renderer busy during 5 s idle                     | 421 ms                  | 65 ms                         |
| JS heap                                           | 109.6 MB                | 24.8 MB                       |
| Heap growth after 20 bot switches                 | -7.3 MB                 | -7.2 MB                       |

The columns do not measure the same amount of work. A server bot's chat opens with the newest page of 50 rows from `conversation.read` and loads older pages on scroll, while fake mode puts all 600 rows in the store. Fake mode also runs the demo Workers' spinners while idle. The server column's worst scroll frame is likely the older page that loads when the scroll reaches the top; its negative DOM node growth fits that, because the reopen goes back to the newest page (not traced frame by frame). The server column has no Gateway: the Gateway-offline banner is on screen, and the reply is sent through the bridge, not the composer (see Benchmark).

### Opening a terminal

Issue #845. ⌘T used to run the steps below one after another: the tmux script, then `tmux -V` (a log line), then `Ghostty.load()`, then attach. The login PATH lookup also blocked the first open, because the runs registry waited for it.

Measured on one Linux machine, medians of 10, before the change:

| Step                                                      | Median |
| --------------------------------------------------------- | ------ |
| Login PATH lookup (first open only)                       | 278 ms |
| `sh -s` creates the tmux window                           | 22 ms  |
| `tmux -V` (log only, before the IPC returned)             | 3 ms   |
| `Ghostty.load` in an Electron renderer, on every terminal | 9 ms   |
| Import of `ghostty-web`                                   | 11 ms  |
| Three attach tmux commands, then the first pty byte       | 15 ms  |
| Rendered prompt (`capture-pane` until a non-space glyph)  | 250 ms |

The rendered prompt is the shell's own startup (min 235 ms, max 280 ms). The first pty bytes, including a cursor, arrived with the attach: about 37 ms from the start of the script when WASM was not on that path.

After the change the module compiles once at window start (about 1 ms to compile the wasm bytes in Node, and one 9 ms `Ghostty.load` in Electron). A warm open runs the script in parallel with instantiating that module (median 21 ms), does not wait for `tmux -V` (the three attach commands were median 14 ms), and draws the cursor before the prompt. The first pty byte was median 38 ms. The rendered prompt stayed median 250 ms, and the pane is already up, so a slow shell shows a cursor instead of a blank wait. A warm spare tmux session was not added: creating the window is about 22 ms, not the main cost. No ssh host with a live ControlMaster was available on this machine, so that target was not timed. Dropping `tmux -V` removes one round trip from an ssh open.

Dev builds log `terminal open <key>: keyPress … firstPaint … ms`.

The issue #942 pass (November 2026) found and fixed a regression in streaming cost; its before and after numbers are in [docs/perf/2026-11.md](../perf/2026-11.md).

## Test plan

- `stableItems.test.ts`, `progressiveRows.test.ts`: the row-identity and chunk arithmetic.
- `Thread.test.tsx`, `MessageActions.test.tsx`: unchanged thread behavior (stick-to-bottom, pill, keyboard, actions).
- `Thread.streamRenders.test.tsx`: delivered bubbles keep their render while a reply streams.
- `scripts/bench-desktop.test.mjs`: option parsing, bundle accounting, the side-by-side rows, the fake server's seed, and the streamed reply.

## Open questions

1. **Real macOS numbers.** The benchmark ran under software rendering. Startup, scroll smoothness with the vibrancy material, and `content-visibility` behavior with a trackpad need a run on the packaged macOS app.
2. **Full virtualization.** A 600-message thread still holds every row in the DOM (about 100k nodes, 110 MB heap). Unmounting off-screen rows would cut both but changes focus, find, and scroll handling.
3. **Streaming Markdown.** Each token re-parses the whole draft. This is small next to the costs above, but grows with very long replies.
4. **Whole-state subscribers.** The sidebar, title bar, and right rail still render on every streamed token because they read the whole assistant state. Moving them to `useAssistantSelector` is the next step for streaming cost.
5. **Startup order.** The main process spends about 40 ms of its own work before it creates the window (about 20 ms of that loading the Gateway settings and device key). On macOS the Keychain read may make that larger; creating the window first needs the connection IPC to be ready before the renderer asks.
