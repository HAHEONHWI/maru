# 0013. M2 workspace shell

- Status: draft
- Milestone: M2 (Desktop workspace)
- Issue: #112
- Related: [PRODUCT.md](../PRODUCT.md) §6 and §9, [DESIGN.md](../../DESIGN.md), ADR [0010](../adr/0010-tiled-pane-layout.md), spec [0005](0005-background-runs.md), issues #114–#124

## Decisions to confirm

The owner has not answered these yet. The spec uses the default in each row. Flipping one changes the sections named.

| # | Question | Default used here | Sections affected |
| --- | --- | --- | --- |
| a | What tiles? | The sidebar and right rail stay. Only the center column tiles, and the chat is one pane kind among others. | Layout model, Right rail |
| b | What does a restart restore? | The last layout only. Named layouts come later (#118). | Layout restore |
| c | Windows | One window. No pane pop-out. | Layout model |
| d | Who drives the browser pane? | The human. Logins are shared by all browser panes and kept across restarts, inside Maru only. Agent control comes later. | Browser pane |
| e | M2 exit | 5 days using only Maru, with no separate terminal app or browser for that work. Target: end of December 2026. | Exit criterion |
| f | Rail tabs (from the mock) | Activity, Runs, Memory. Subagents becomes a section of Activity. Library moves to the chat pane's header menu. | Right rail |

## Goal

Turn the Desktop window from a fixed sidebar, conversation, and rail into a workspace where the chat, terminals, runs, and a browser sit side by side in tiled panes. It should be the app the owner opens every day for agent work.

## Visual target

The owner accepted a mock for M2. It keeps the quiet near-black look of the current assistant app: a bot avatar grid and recent chats on the left, a center column split into panes, and a collapsible rail on the right. Implementing PRs match these shots. Token values in the mock are not adopted; DESIGN.md tokens stay.

| Shot | Shows |
| --- | --- |
| ![Default layout](../design/m2/default.png) | Chat pane on the left half; a run pane (watching, with the floating pill) over a browser pane on the right half; rail on Activity. |
| ![Command palette](../design/m2/palette.png) | ⌘K palette over the workspace, bots with one-line previews and ⌘1–⌘8 hints. |
| ![Terminal find](../design/m2/find.png) | ⌘F find box in the run pane with match count, previous, next, and close; matches highlighted. |

All names and content in the shots are synthetic.

## User stories

- I keep the chat with a bot open on the left while its run streams in a terminal pane on the right, and a dev server page sits under it.
- I split, focus, move, and close panes from the keyboard without touching the mouse.
- I quit Maru and open it again; the same panes come back with the same chats, terminals, runs, and pages.
- I press ⌘K and either jump to a bot or run a workspace action such as "Split right" or "Open run in pane".
- I search a terminal's scrollback with ⌘F.

## Scope

| In | Out (later or never) |
| --- | --- |
| Split tree of panes in the center column | Tiling the sidebar or the rail |
| Chat, terminal, run, and browser panes | Editor and notes panes (M3) |
| Restore the last layout after restart | Named layouts (#118) |
| Keyboard split, focus, move, maximize, close | Pane pop-out and multiple windows |
| ⌘K palette with workspace actions | Tabs inside a pane |
| ⌘F find in terminal and run panes | Agent control of the browser pane |
| Human-driven browser pane with persisted logins | Browser extensions, devtools as a pane |

## Layout model

- The window has four regions: title bar, sidebar, workspace, and right rail. Sidebar and rail behave as in M1 (resize, collapse, rail floating below 1100 px).
- The workspace holds a split tree. An inner node splits its area into a row or a column of two or more children with fractional sizes. A leaf is one pane. ADR 0010 fixes the data shape.
- Every pane shows one thing. There are no tab strips. To swap what a pane shows, open something into it from the sidebar, rail, or palette.
- The default layout is one chat pane, so a fresh install looks like M1.
- A pane is at least 240 px wide and 120 px tall. When the window is too small for the tree, the focused pane fills the workspace and the others stay in the tree; focus keys and the palette still reach them.
- One pane has focus at a time. Opening a chat from the sidebar fills the focused chat pane, or the most recently focused one. Opening a run, terminal, or URL focuses the pane that already shows it, or else splits the focused pane to the right.

## Pane kinds

| Kind | Shows | Notes |
| --- | --- | --- |
| Chat | One bot session: thread, working trace, composer | Same component as the M1 conversation column. Several chat panes may be open. The title bar pill follows the focused chat pane. |
| Terminal | The user's own shell (spec 0005 terminal pane) | Opens in control. Close asks to confirm and ends the shell. |
| Run | A background run's live terminal | Opens watching. The floating pill switches to control and back. Closing the pane only detaches; the run keeps going. |
| Browser | One web page | See Browser pane. |
| New pane | A short picker | Shown in a fresh split: Chat, New terminal, Open run, Open URL. Esc closes the pane. |

## Pane chrome

- One-line header, `--size-control` tall, on `--bg`, separated by a hairline. Left: kind icon and title in muted text, then a secondary label: the location badge for terminals and runs ("train-eval · tmux" with `test-box`), the URL for a browser pane, the bot name for chat.
- Right: icon buttons that appear on pane hover or when focus is inside the pane, and stay hidden otherwise. Terminal and run: Find, Maximize, Close. Browser: Back, Forward, Reload, Open in system browser, Maximize, Close. Chat: Library (files in this chat), Maximize, Close. Each icon has a tooltip and an accessible name.
- The focused pane's header text is full contrast and its outline is `--border-strong`. Others use muted text and `--border`. The keyboard focus ring stays the accent ring.
- Between panes, a separator reuses the panel resize handle: drag, arrow keys move by 2% of the parent, double-click splits evenly. Horizontal and vertical orientations.
- Run pane: a floating pill centered near the bottom reads "Watching" with an eye icon and a high-contrast "Take control" button. In control it reads "You have control" with "Release". It replaces the M1 toolbar toggle; behavior and audit log stay as in spec 0005.
- Find box (⌘F in a terminal or run pane): a small field at the top right of the pane with "n / m", previous, next, and close. Enter and Shift+Enter step, Esc closes and returns focus to the terminal. It searches the scrollback our own code reads, since ghostty-web has no search addon (ADR 0005, #122).

## Focus and keyboard

Shortcuts use ⌘ on macOS. On Linux and Windows they use Ctrl+Shift, so Ctrl+D, Ctrl+W, and Ctrl+F still reach the shell. The palette stays Ctrl+K as in M1.

| Action | macOS |
| --- | --- |
| Command palette | ⌘K |
| Open bot 1–8 (sidebar order) | ⌘1–⌘8 |
| Find in terminal or run pane | ⌘F |
| Split right / split down | ⌘D / ⌘⇧D |
| Focus neighbor pane | ⌘⌥ + arrow |
| Move focused pane | ⌘⌥⇧ + arrow (swaps with the neighbor) |
| Maximize or restore focused pane | ⌘⇧↩ |
| Close focused pane | ⌘W |
| Focus sidebar / workspace / rail | F6 cycles regions |

- Focus moves to the pane's main control: the composer for chat, the terminal for terminal and run, the address field for an empty browser pane.
- Pointer drag of a pane header onto another pane's edge moves it there. Every drag move has the keyboard equivalent above.
- Closing the last pane leaves one empty chat pane.
- The workspace is a `group` labelled "Workspace". Each pane is a `region` labelled by its title. Focus changes are not announced; titles are.

## Layout restore

- Maru saves the tree, sizes, focused pane, maximized pane, and each pane's content reference after every change (debounced) and on quit. Storage and versioning are in ADR 0010.
- What each pane restores:

| Kind | Restores | When it cannot |
| --- | --- | --- |
| Chat | The session key, scrolled to the NEW divider as in M1 | The session is gone: the pane shows the bot's newest chat. |
| Terminal | Reattach to the tmux window (#117) | No tmux at that location or the window ended: "This terminal ended when Maru quit." with New terminal. |
| Run | Reattach, always watching | The run's window is gone: the run's finished view from its run directory. |
| Browser | The last URL, not history | Load error shows in the page as usual. |

- A location that cannot be reached at start keeps its panes with a "Reconnecting to <location>" line and retries; other panes load normally.
- "Reset layout" in the palette returns to the default layout. It closes panes, not shells or runs; terminals stay listed in the Runs tab.

## Browser pane

- For the human in M2. Agents cannot read or drive it, and nothing in it is sent to the Gateway.
- All browser panes share one persistent session partition, so a login in one pane holds in the others and after restart. The partition is separate from the app renderer's session and is not shared with the system browser.
- It runs as an Electron `<webview>` so the ⌘K palette, menus, and dialogs can draw over it; a native `WebContentsView` would sit above the DOM. Main forces the partition, strips any preload, and turns off Node in `will-attach-webview`.
- Permissions such as camera, microphone, location, and notifications are denied in M2. Downloads go to the system Downloads folder.
- Links from chat and terminals open in a browser pane (#120). ⌘-click opens in the system browser.
- Agent control (screenshots, clicks, form fill) is a later spec and will go through the approval path in PRODUCT.md §4.

## Command palette

Same look as the mock: a centered field reading "Search bots, chats, actions…", grouped rows, and the shortcut on the right of each row.

| Group | Rows |
| --- | --- |
| Bots | Each bot with avatar and its last message as a one-line preview, ⌘1–⌘8 |
| Chats | Recent chats by title and bot |
| Workspace | Split right, Split down, Focus pane…, Move pane…, Maximize pane, Close pane, Reset layout |
| Open | New terminal, Open run in pane… (lists runs from every location), Open URL in pane… (a typed URL becomes "Open <url> in browser pane") |
| Settings | Settings sections, theme, show test sessions |

- With an empty query: Bots, then the five most recent actions under Workspace. Typing filters every group. A leading `>` limits results to actions.
- Actions that need a target ("Focus pane…", "Open run in pane…") show a second list in the same palette; Backspace on an empty field goes back.
- Running an action closes the palette and returns focus to the affected pane.

## Right rail

- The rail stays a list surface for status and steering. It does not host panes or full-height terminals any more.
- Tabs: **Activity** (Runs, Subagents, Approvals, and an optional Upcoming card for the next routine), **Runs** (New terminal, New run, terminals, background runs from every location), **Memory** (as M1).
- Selecting a run or terminal in the rail opens it in a pane (see Layout model). Selecting a subagent opens its conversation in the rail, full height, as in M1.
- The Upcoming card shown in the mock is optional. If it is dropped, upcoming routines stay in Settings → Briefings and the Activity list.

## DESIGN.md changes

This PR adds the M2 workspace to DESIGN.md Principles, Layout, and Components. Implementing PRs then update:

- Layout: the conversation column row becomes the workspace; the right rail row loses the Library and Subagents tabs and the full-height terminal (#114).
- Components: Terminal pane and Run terminal rows point to pane chrome and the watching pill (#114, #117).
- Command palette row: groups and actions (#121).
- tokens.css and the Layout token table, for any new value such as pane minimums, in the same commit.

## Security and approvals

- No new agent-facing capability. The browser partition never gets a preload bridge.
- Take control in a run pane keeps the spec 0005 audit entry.
- The layout file stores session keys, run ids, folder paths, and URLs. It stays in the app's user data folder and is never sent anywhere.

## Exit criterion

M2 is done when the owner works 5 days using only Maru for agent work, with no separate terminal app or browser open for it, by 2026-12-31 (#124). A short log in #124 records each day and any time they left Maru and why.

## Test plan

- Tree operations (split, close, move, resize, maximize) keep fractions summing to 1 and never produce an empty inner node.
- Saved layout round-trips; an unknown or newer version falls back to the default layout without losing the file.
- Restore with a missing tmux window, a removed session, and an unreachable location shows the fallback states above.
- Keyboard: every action in the table works with a screen reader on and without a pointer.
- Palette: empty query order, `>` filter, nested lists, Backspace back.
- Browser: login survives restart; the renderer's preload is not exposed; denied permission prompts never show.

## Open questions

- Should a chat pane be able to pin a bot so the sidebar never replaces it? Not needed for exit; revisit after #124.
