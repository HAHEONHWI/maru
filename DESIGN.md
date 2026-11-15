# Maru design

This file is the single source of truth for how the Maru desktop panel looks and behaves.
[`tokens.css`](apps/desktop/src/renderer/assistant/tokens.css) implements the design tokens below, and
[`design.test.ts`](apps/desktop/src/design.test.ts) fails when the two disagree or when a text color drops below the contrast target.
Change this file and `tokens.css` in the same commit.

## Principles

- **Grok-style layout, Codex polish.** Agents on the left, one centered conversation column, and a right rail for live work. Details stay quiet until you need them.
- **Dark first.** Dark is the default theme. Light is a full peer that follows the same tokens.
- **One accent.** The accent marks focus, selection, the send button, and progress. Everything else is neutral gray. Status colors only mean status.
- **Own components on Radix Primitives.** Radix supplies behavior: focus management, keyboard support, and ARIA. Maru's own CSS supplies every pixel. No component library styles ship.
- **Process is muted, content is clear.** Traces, timestamps, and meta lines use muted text. Replies and the user's words use full contrast.
- **Everything running is visible and steerable.** Chat runs, subagents, and background runs show where they are and how to stop or steer them ([PRODUCT.md](docs/PRODUCT.md) §4.9).

## Building components

- Build Maru's own components on Radix Primitives.
- Copying proven MIT or Apache-2.0 code, such as shadcn/ui or Vercel AI Elements, is allowed when it saves work. Record each copy in [`docs/PROVENANCE.md`](docs/PROVENANCE.md) and in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) section (b), and keep its license notice.
- Add a dependency only for a proven part that is hard to build well, such as Markdown parsing or syntax highlighting. [ADR 0004](docs/adr/0004-assistant-panel-renderer-dependencies.md) lists the current ones.
- Every value in component CSS comes from a token. A new value becomes a token first.

## Design tokens

Tokens are CSS custom properties. Themes switch on `<html data-theme>`. The accent is the user's choice from Settings, written to `--accent` on `<html>`. `--on-accent` picks dark or light ink for text on it.

### Theme colors

Each theme sets these on `:root[data-theme]`. Dark is the default.

#### Surfaces and lines

| Token               | Dark                      | Light               |
| ------------------- | ------------------------- | ------------------- |
| `--bg`              | `#111111`                 | `#ffffff`           |
| `--bg-sidebar`      | `#161616`                 | `#f7f7f7`           |
| `--surface`         | `#1a1a1a`                 | `#f9f9f9`           |
| `--surface-raised`  | `#202020`                 | `#ffffff`           |
| `--surface-overlay` | `#1c1c1c`                 | `#ffffff`           |
| `--surface-sunken`  | `#0c0c0c`                 | `#f1f1f1`           |
| `--hover`           | `rgb(255 255 255 / 0.05)` | `rgb(0 0 0 / 0.04)` |
| `--pressed`         | `rgb(255 255 255 / 0.08)` | `rgb(0 0 0 / 0.07)` |
| `--selected`        | `rgb(255 255 255 / 0.07)` | `rgb(0 0 0 / 0.06)` |
| `--border`          | `rgb(255 255 255 / 0.07)` | `rgb(0 0 0 / 0.08)` |
| `--border-strong`   | `rgb(255 255 255 / 0.13)` | `rgb(0 0 0 / 0.14)` |
| `--border-focus`    | `rgb(255 255 255 / 0.26)` | `rgb(0 0 0 / 0.28)` |
| `--scrim`           | `rgb(0 0 0 / 0.55)`       | `rgb(0 0 0 / 0.28)` |

#### Text

| Token           | Dark            | Light                                            |
| --------------- | --------------- | ------------------------------------------------ |
| `--text`        | `#ececec`       | `#171717`                                        |
| `--text-muted`  | `#a8a8a8`       | `#5e5e5e`                                        |
| `--text-faint`  | `#8a8a8a`       | `#707070`                                        |
| `--accent-text` | `var(--accent)` | `color-mix(in srgb, var(--accent) 72%, #000000)` |

#### Bubbles and code

| Token                | Dark                                                             | Light                                                            |
| -------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `--bubble-assistant` | `#1d1d1d`                                                        | `#f4f4f4`                                                        |
| `--bubble-user`      | `#2b2b2b`                                                        | `#e9e9e9`                                                        |
| `--bubble-error`     | `color-mix(in srgb, var(--danger) 12%, var(--bubble-assistant))` | `color-mix(in srgb, var(--danger) 10%, var(--bubble-assistant))` |
| `--code-bg`          | `#151515`                                                        | `#f6f6f6`                                                        |
| `--code-inline-bg`   | `rgb(255 255 255 / 0.07)`                                        | `rgb(0 0 0 / 0.06)`                                              |

#### Status

| Token                 | Dark      | Light     |
| --------------------- | --------- | --------- |
| `--status-working`    | `#3fbf7f` | `#1f9d61` |
| `--status-idle`       | `#6a6a6a` | `#b0b0b0` |
| `--status-needs-user` | `#e9a23b` | `#d08414` |
| `--status-error`      | `#ef6461` | `#d9433f` |
| `--danger`            | `#ef6461` | `#c4352f` |
| `--warning`           | `#e9a23b` | `#d08414` |
| `--badge-bg`          | `#ececec` | `#171717` |
| `--badge-text`        | `#111111` | `#ffffff` |

#### Avatar palette

Soft circle backgrounds for agent faces. The face SVG uses its own cream fill and dark ink so it stays readable on every swatch. Defaults pick a slot from the agent id; the user can override it in Edit agent.

| Token         | Dark      | Light     |
| ------------- | --------- | --------- |
| `--avatar-1`  | `#4a5f7a` | `#dce7fb` |
| `--avatar-2`  | `#65567a` | `#e8e0f7` |
| `--avatar-3`  | `#3f6654` | `#d9efe3` |
| `--avatar-4`  | `#7a6148` | `#f7e5d1` |
| `--avatar-5`  | `#7a4f64` | `#f6dcea` |
| `--avatar-6`  | `#3f6668` | `#d5eeef` |
| `--avatar-7`  | `#6a6648` | `#f1edcf` |
| `--avatar-8`  | `#5a5a5a` | `#e8e8e8` |
| `--avatar-9`  | `#4f6848` | `#e0edd8` |
| `--avatar-10` | `#7a5550` | `#f5ddd9` |

#### Subagent dots

| Token     | Dark      | Light     |
| --------- | --------- | --------- |
| `--dot-1` | `#6ea8fe` | `#2f6fdb` |
| `--dot-2` | `#b18cff` | `#7c4ddb` |
| `--dot-3` | `#4fd1a5` | `#13916a` |
| `--dot-4` | `#f2b84b` | `#b7791f` |
| `--dot-5` | `#f47c9a` | `#d23f6a` |
| `--dot-6` | `#8fd16a` | `#3f8f1f` |

#### Shadows

| Token         | Dark                                                            | Light                                                    |
| ------------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| `--shadow-sm` | `0 1px 2px rgb(0 0 0 / 0.4)`                                    | `0 1px 2px rgb(0 0 0 / 0.06)`                            |
| `--shadow-md` | `0 6px 20px rgb(0 0 0 / 0.35), 0 0 0 1px var(--border)`         | `0 6px 20px rgb(0 0 0 / 0.08), 0 0 0 1px var(--border)`  |
| `--shadow-lg` | `0 24px 64px rgb(0 0 0 / 0.55), 0 0 0 1px var(--border-strong)` | `0 24px 64px rgb(0 0 0 / 0.16), 0 0 0 1px var(--border)` |

#### Syntax highlighting

| Token              | Dark      | Light     |
| ------------------ | --------- | --------- |
| `--syntax-keyword` | `#c792ea` | `#8b3fc4` |
| `--syntax-string`  | `#a5d6a7` | `#237a3b` |
| `--syntax-number`  | `#f5b97a` | `#b4570d` |
| `--syntax-comment` | `#6f6f6f` | `#9a9a9a` |
| `--syntax-title`   | `#82aaff` | `#2457c5` |
| `--syntax-attr`    | `#ffcb6b` | `#956200` |
| `--syntax-builtin` | `#89ddff` | `#0a7a8a` |
| `--syntax-meta`    | `#9b9b9b` | `#6b6b6b` |

### Shared tokens

These do not change with the theme.

#### Typography

| Token               | Value                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `--font-sans`       | `-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, 'Noto Sans', 'Liberation Sans', sans-serif` |
| `--font-mono`       | `ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace`                         |
| `--font-emoji`      | `'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif`                                |
| `--text-2xs`        | `10px`                                                                                                 |
| `--text-xs`         | `11px`                                                                                                 |
| `--text-sm`         | `12px`                                                                                                 |
| `--text-md`         | `13px`                                                                                                 |
| `--text-base`       | `14px`                                                                                                 |
| `--text-lg`         | `16px`                                                                                                 |
| `--text-xl`         | `20px`                                                                                                 |
| `--text-2xl`        | `24px`                                                                                                 |
| `--leading-tight`   | `1.3`                                                                                                  |
| `--leading`         | `1.55`                                                                                                 |
| `--weight-regular`  | `400`                                                                                                  |
| `--weight-medium`   | `500`                                                                                                  |
| `--weight-semibold` | `600`                                                                                                  |
| `--tracking-caps`   | `0.06em`                                                                                               |

#### Spacing

| Token         | Value  |
| ------------- | ------ |
| `--space-0`   | `2px`  |
| `--space-1`   | `4px`  |
| `--space-1-5` | `6px`  |
| `--space-2`   | `8px`  |
| `--space-3`   | `12px` |
| `--space-4`   | `16px` |
| `--space-5`   | `20px` |
| `--space-6`   | `24px` |
| `--space-8`   | `32px` |

#### Radii

| Token           | Value   |
| --------------- | ------- |
| `--radius-xs`   | `4px`   |
| `--radius-sm`   | `6px`   |
| `--radius-md`   | `8px`   |
| `--radius-lg`   | `12px`  |
| `--radius-xl`   | `16px`  |
| `--radius-2xl`  | `22px`  |
| `--radius-full` | `999px` |

#### Sizes

| Token                      | Value   |
| -------------------------- | ------- |
| `--hairline`               | `1px`   |
| `--size-control-sm`        | `24px`  |
| `--size-control`           | `30px`  |
| `--size-chip`              | `28px`  |
| `--size-topbar`            | `52px`  |
| `--titlebar-traffic-inset` | `78px`  |
| `--size-avatar-xs`         | `18px`  |
| `--size-avatar-sm`         | `24px`  |
| `--size-avatar-md`         | `32px`  |
| `--size-avatar-lg`         | `48px`  |
| `--size-avatar-xl`         | `64px`  |
| `--size-avatar-rail`       | `40px`  |
| `--size-dot`               | `7px`   |
| `--size-status-dot`        | `12px`  |
| `--size-badge`             | `18px`  |
| `--size-spinner`           | `12px`  |
| `--size-subagent-dot`      | `10px`  |
| `--size-step-icon`         | `22px`  |
| `--size-switch-width`      | `30px`  |
| `--size-switch-height`     | `18px`  |
| `--size-switch-knob`       | `14px`  |
| `--size-swatch`            | `20px`  |
| `--hex-input-width`        | `84px`  |
| `--url-input-width`        | `260px` |
| `--attachment-name-max`    | `220px` |

#### Layout

| Token                   | Value   |
| ----------------------- | ------- |
| `--sidebar-width`       | `272px` |
| `--sidebar-rail-width`  | `64px`  |
| `--right-rail-width`    | `320px` |
| `--column-width`        | `720px` |
| `--palette-width`       | `600px` |
| `--modal-width`         | `760px` |
| `--modal-height`        | `560px` |
| `--modal-nav-width`     | `196px` |
| `--menu-width`          | `260px` |
| `--menu-max-height`     | `320px` |
| `--composer-max-height` | `220px` |
| `--code-max-height`     | `240px` |
| `--user-bubble-max`     | `78%`   |

#### Layers

| Token         | Value |
| ------------- | ----- |
| `--z-menu`    | `20`  |
| `--z-drop`    | `10`  |
| `--z-rail`    | `30`  |
| `--z-overlay` | `50`  |
| `--z-tooltip` | `60`  |

#### Motion

| Token             | Value                        |
| ----------------- | ---------------------------- |
| `--duration-fast` | `120ms`                      |
| `--duration`      | `180ms`                      |
| `--easing`        | `cubic-bezier(0.2, 0, 0, 1)` |

#### Accent and focus

| Token                 | Value                                                |
| --------------------- | ---------------------------------------------------- |
| `--ink-dark`          | `#111111`                                            |
| `--ink-light`         | `#ffffff`                                            |
| `--accent`            | `#4c8dff`                                            |
| `--on-accent`         | `var(--ink-light)`                                   |
| `--accent-line`       | `color-mix(in srgb, var(--accent) 55%, transparent)` |
| `--focus-ring-width`  | `2px`                                                |
| `--focus-ring-offset` | `1px`                                                |

## Layout

| Region              | Size                                                   | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Title bar           | full width, `--size-topbar` high                       | Unified toolbar. On macOS the window uses `titleBarStyle: hiddenInset` so traffic lights sit in the bar (`--titlebar-traffic-inset` clears them). The bar is a drag region; controls are `no-drag`. Left: sidebar toggle, search (⌘K / Ctrl+K), new chat. Center: agent avatar + display name and session title in a pill chat switcher. Right: Actions menu (Share placeholder) and the Activity rail toggle. Linux and Windows keep a normal frame and show the same toolbar inside the client area. |
| Sidebar             | `--sidebar-width`, collapses to `--sidebar-rail-width` | Scroll stack starts with no top pad so Briefings sits right under the title bar, with `--space-2` between Briefings, the agent grid, and Recent (same in connected, disconnected, and empty states). Briefings entry with an unread badge. Agent grid with avatar face, status dot, and unread badge (right-click a tile to edit). Recent chats, eight visible and the rest in a collapsible "Hidden" group. Account menu at the bottom. No duplicate icon row (those controls live in the title bar). |
| Conversation column | up to `--column-width`                                 | Connection banner. The thread. The composer dock with the subagent chip. When no agent is loaded and the connection failed, the thread area shows the connect empty state instead.                                                                                                                                                                                                                                                                                                                     |
| Composer            | `--column-width`                                       | Attach, a growing text box, voice (not yet available), and Send. Send turns into Stop while a run works. Files drop anywhere on the column.                                                                                                                                                                                                                                                                                                                                                            |
| Right rail          | `--right-rail-width`                                   | Agent header and four tabs: **Activity** (runs, background runs, recent subagents, approvals, upcoming routines), **Library** (files shared in the chat, filtered by media or file), **Subagents** (the chat's subagents, or one subagent's conversation), and **Runs** (all background runs, or one run's terminal). Below 1100 px wide it floats over the conversation.                                                                                                                              |
| Command palette     | `--palette-width`                                      | Opens with Ctrl+K or ⌘K. Search agents, chats, and settings. Arrow keys move, Enter opens, Esc closes.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Settings            | `--modal-width` by `--modal-height`                    | Sections on the left (General, Connection, Runs, Usage). General has theme, accent, and runtime versions. Connection has the Gateway URL, the token, optional Cloudflare Access Client ID and Client Secret, Test connection, Save, and the live status. Runs has where runs live (this computer or over ssh), the ssh host, the tmux session, the runs folder, and Save.                                                                                                                              |

## Components

| Component                           | Radix primitive            | States and behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Message bubble                      | none                       | User bubbles sit on the right, filled. Assistant bubbles sit on the left. Sending is dimmed, failed shows "Not sent" with the reason, an error reply gets a danger tint, a streaming draft pulses an accent outline. Hovering or focusing a message shows its toolbar and its time; the time's tooltip has the full date. Each message is an `article` labelled with its sender and full time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Message toolbar                     | DropdownMenu (react, more) | A `role="toolbar"` row of small icon buttons under a delivered message: Reply, Copy (Markdown), Add reaction, Edit and resend (only the user's last message), Regenerate (only the agent's reply after it), and More (Copy as Markdown, Copy as plain text, Jump to quoted message). Edit and Regenerate hide while a run works or the Gateway is offline. One tab stop; Left and Right move, Home and End jump, Esc returns to the message. It stays visible while one of its menus is open. Copies are announced in a polite status line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Message shortcuts                   | none                       | Messages share one tab stop in the thread: Up and Down move between them, Home and End jump to the first and last, Enter moves into the toolbar. On a focused message: R reply, C copy Markdown, Shift+C copy plain text, E edit, G regenerate, J jump to the quoted message, + add a reaction. In the composer, Up in an empty box edits the last message and Esc cancels a reply or an edit. Each message lists its keys in `aria-keyshortcuts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Reply quote                         | none (button)              | Above a user message that replied to another: a reply icon, the sender, and a one-line excerpt behind a `--border-strong` left rule, muted. Pressing it scrolls to the quoted message, focuses it, and flashes it with `--selected` for 1.6 s. It is disabled when the quoted message is not in the loaded history.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Composer context chip               | none                       | Inside the composer above the text box while replying or editing. A `--accent-line` left rule on `--surface-sunken`. Reply reads "Replying to **sender**" and an excerpt. Edit reads "Editing your message. Sending replaces it and the replies after it." and Send is labelled "Send edited message". A close button cancels, as does Esc.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Reaction chips                      | DropdownMenu (picker)      | Pills under the bubble with the emoji and count, `--size-control-sm` high. The user's own is `aria-pressed` with an accent tint; pressing toggles it. The picker offers 👍 👎 ❤️ 😂 🎉 🙏 in one row and marks the ones already chosen. A reaction the Gateway refused stays on this device with a dashed outline, an "Only on this device" note, and the reason in its tooltip and label.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Day stamp                           | none                       | Above the first message, after a gap of 30 minutes, and at each new day: "Today 9:00 AM", "Yesterday", a weekday within a week, then a date.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| NEW divider                         | none                       | Above the first message that arrived since you last read the chat. The thread opens a third of the way above it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Event line                          | none                       | Centered muted line for system events, such as a handoff to another agent or "Stopped".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Working-for trace                   | Collapsible                | A muted "Working for 21s ›" line under the latest turn. It counts up every second, and its steps are open while the run or any subagent it started still works. It reads "Worked for 21s" when the run is done, and folds once its subagents finish too, unless you opened or closed it yourself. Failed and stopped runs read "Failed after" and "Stopped after". Saved tool calls in history fold into a "Worked for" block between the question and the reply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Tool step row                       | Collapsible                | Tool icon, title, and a spinner, check, or error mark. Folded by default. Opening it shows the input and output in code blocks, cut to 4 KB by the main process. Tool input and output only render, never run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Subagent row                        | none (button)              | Stable colored dot from the session key, label, current activity, model, elapsed time (hidden when a finished subagent reports no run time), and a spinner, check, or error mark. Grouped under "Running N subagents", or "N subagents" when all are done. Each row sits under the run that spawned it, matched by the child session named in the spawn result. Opens the subagent in the rail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Subagent chip                       | none (button)              | "N subagents" above the composer while any subagent of the open chat runs. Opens the Subagents tab.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Subagent conversation               | Tabs                       | Back button, dot, label, and status. The task prompt as a user bubble, then steps and replies, live. The composer reads "Send follow-up with subagent." and sends to that subagent. Stop appears while it runs. Opening a subagent never changes the selected chat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Count badge, unread dot, status dot | none                       | Count badges cap at 99+. Status dots: working, idle, needs you, error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Agent avatar                        | none                       | Cream blob face SVG (`plain`, `spects`, `sprout`, `beanie`, `bow`, `antenna`, `flower`, `spark`, `phones`, `lens`, `cone`, `leaf`, `blush`, `ribbon`, `crown`, `moon`) on `--avatar-N`. Same look at every size. Gateway emoji is not shown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Edit agent                          | Dialog                     | Opened from a tile context menu or the right-rail header. Preview, display name, avatar grid, color swatches, Save / Reset. Overrides live in main-process `agent-appearance.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Toggle                              | Switch                     | Routine on and off. Read-only until the Gateway API supports changing it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Settings row                        | RadioGroup                 | Label and description on the left, control on the right. Theme is a segmented radio group. Accent is a swatch radio group plus a hex field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Title bar                           | none (toolbar)             | Full-width chrome above sidebar, conversation, and rail. Drag region on macOS with `hiddenInset`; interactive children are `no-drag`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Menu                                | DropdownMenu               | The title-bar chat switcher, the Actions menu (Share placeholder), and the account menu. Arrow keys move, type-ahead jumps, Esc closes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Dialog                              | Dialog                     | The command palette and Settings. Focus stays inside until closed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tabs                                | Tabs                       | Rail tabs and Settings sections. Arrow keys move between tabs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Icon button                         | Tooltip                    | Every icon-only button has a label and shows it as a tooltip on hover or focus.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Approvals                           | none                       | Owned by `src/renderer/approvals` and mounted in the Activity tab when the desktop bridge is present.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Connection form                     | none                       | Gateway URL field (`--url-input-width`, mono, red border when it is not a `ws://` or `wss://` URL). The token is write-only: the row shows dots and its source, never the value. Replace opens a password field with Cancel, Clear marks it for removal with Undo. An optional Cloudflare Access card has the same write-only Client ID and Client Secret rows. Test connection and Save sit right-aligned under the cards. Save is the accent button. Both are disabled while one runs or the draft is invalid. A status line under the buttons reports the result: ok, pairing required, or a connection problem with its next action and raw cause (see Connection problem). A Status card shows the live connection and "This device" with its short device code. When the device identity could not be saved this run, a "Device identity" row reads "This run only" and says why. A Diagnostics card has "Copy diagnostics" (a secret-free report on the clipboard; the button then reads "Copied") and "Open logs folder". In the browser preview the section only says it needs the desktop app. |
| Connect empty state                 | none                       | A globe icon, a title, one muted line, and an accent "Open Connection settings" button. It replaces the blank thread when no agent is loaded and the connection has failed or keeps retrying. With a connection problem the title is the problem headline, then the next action and the raw cause in a selectable mono line. Without one it reads "Connect to your Gateway". During the first attempt the thread reads "Connecting to the Gateway…" instead. The connection banner above it keeps the live status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Connection banner                   | none                       | Pill above the thread while the Gateway is not connected. A warning dot pulses while connecting or retrying. A danger dot marks a failure, such as a rejected token. The banner text is the problem headline followed by its next action in faint text, never a bare "Connection lost". Whenever a problem is shown, the banner adds a "Connection settings" link. While the Gateway waits for the owner to approve this device, the banner reads "Waiting for approval on your Gateway" with the pulsing warning dot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Connection problem                  | none                       | Every failed or retrying connection carries a code, a headline, a next action, and the raw cause. Codes: `dns` (can't find the host), `tls` (certificate not accepted), `timeout`, `unreachable`, `upgrade-rejected` (a proxy or tunnel answered HTTP), `access-rejected` (Cloudflare Access), `gateway-auth-failed`, `gateway-refused`, `insecure-url` (plain `ws://` to a remote host), `invalid-config`, `identity-unavailable`, `app-error`, and `closed` (a live connection dropped). The banner, the connect empty state, the Test connection result, and the approvals card ("Gateway offline." then the headline and action) all read from the same table in `src/shared/problems.ts`. Retrying problems use the warning tone, the rest danger.                                                                                                                                                                                                                                                                                                                                                  |
| Pairing state                       | none                       | Shown while the Gateway answers `pairing-required`. Warning tone, not danger, because nothing is broken and Maru keeps retrying with backoff. Title "Waiting for approval on your Gateway". A lead line names the short device code (first 8 characters of the device id, lowercase like `openclaw devices list`): "Approve device <code> on the Gateway host:". The command follows in a selectable mono line: `openclaw devices approve <request id>`. When the Gateway sent no request id, the lead reads "Find the request from device <code> on the Gateway host:" and the command is `openclaw devices list`. One muted line says Maru keeps retrying and connects once approved. In the empty state, "Open Connection settings" is a plain button, not the accent one. It appears in the connect empty state (in place of "Connect to your Gateway"), the Connection Status card, and the Test connection result. A revoked or removed device returns to this state with a new request.                                                                                                           |
| Text button                         | none                       | `--size-control` high, raised surface with a strong hairline. The primary variant fills with the accent. Disabled drops to half opacity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Background run row                  | none (button)              | State dot, run name, and elapsed time on the first line. State, last activity, and an engine badge (Claude Code or Cursor, hairline pill) on the second. The last line on screen while running, or the result's first line when done, in mono on the third. The Activity tab shows six, running first. A source line above the list reads "On this computer" or "On <host> over ssh". An ssh or folder problem shows as a danger-outlined note in place of the list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Run terminal: watching              | none                       | The default when a terminal opens. Status reads "Live · watching". The main process attaches a read-only tmux client and drops input, and full-screen apps get no arrow keys from the wheel. Quick keys are hidden. A muted line under the terminal says keys and paste do not reach the run until you take control. Stop stays available behind its confirm dialog.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Run terminal: take control          | none (toggle button)       | "Take control" with `aria-pressed`. Pressing it re-attaches the tmux client read-write. Status reads "Live · you have control" in `--accent-text`, and the quick keys appear. Pressing it again re-attaches read-only and returns to watching. Each change is in the runs audit log.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Status line                         | none                       | A `--size-dot` dot and muted small text. Green (`--status-working`) for ok, `--warning` for pending, `--danger` for errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Accessibility

- Target WCAG 2.2 AA.
- Every action works from the keyboard. Radix primitives handle focus trapping in dialogs and arrow-key focus in menus, tabs, and radio groups.
- The focus ring is `--focus-ring-width` of `--accent-line` at `--focus-ring-offset`, on `:focus-visible` only.
- Text tokens (`--text`, `--text-muted`, `--text-faint`, `--danger`) reach 4.5:1 on `--bg`, `--bg-sidebar`, `--surface`, and `--surface-raised` in both themes. The design test checks this. Links and the NEW divider use `--accent-text`, which darkens the accent in light theme.
- Messages use roving focus: the thread is one tab stop, arrow keys move between messages, and each message toolbar is one more tab stop with arrow keys inside. Message shortcuts are single keys and only act while the message itself has focus, so typing in the composer never triggers them.
- Conversations are `role="log"` with `aria-live="polite"`, so streamed replies are announced. Ticking timers and elapsed times are hidden from assistive tech so they do not announce every second. Their buttons carry stable labels instead.
- Icon-only buttons have an accessible name. Status marks have a text label: Running, Done, Failed, or Stopped.
- `prefers-reduced-motion: reduce` turns off animations and transitions, including spinners. Timer text still updates.
- `eslint-plugin-jsx-a11y` recommended rules run on every renderer component.

## App icon

Placeholder brand mark for packaging (electron-builder `icon`):

- Source: [`apps/desktop/build/icon.svg`](apps/desktop/build/icon.svg) — original, minimal dark rounded square with a light roof and floor ("maru") line.
- Raster: [`apps/desktop/build/icon.png`](apps/desktop/build/icon.png) (1024×1024), generated from that geometry with a small Node script (zlib PNG; ImageMagick / rsvg-convert were not available).

Replace both before a public release when a final mark exists.

## References

These guided the look. Nothing was copied from them.

- The user's current assistant app: the chat layout, the agent grid, and the working trace with subagent rows.
- A desktop coding assistant: the "Worked for" trace and quiet step rows.
- shadcn/ui Command: the command palette's structure only.
