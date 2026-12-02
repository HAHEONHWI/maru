# 0009. Unified title bar

- Status: accepted
- Milestone: M1 (Grok Bot replacement)
- Issue: #66
- Related: [DESIGN.md](../../DESIGN.md), [0001-assistant-panel.md](0001-assistant-panel.md)

## Goal

Use the desktop window chrome as a real toolbar. The empty macOS title strip becomes a unified bar with navigation, the current agent context, and rail actions, matching the layout pattern of Grok Bot / Codex / Aside-style apps.

## User stories

- I want to drag the window from the top bar, and still click the controls in it.
- I want sidebar toggle, search (⌘K / Ctrl+K), and new chat next to the traffic lights (or at the left of the toolbar on Linux/Windows).
- I want the current agent (avatar and name) centered as one pill that opens bot info.
- I do not want a right-sidebar toggle on the title bar.
- I do not want the same icons duplicated in the sidebar header.

## Scope

| In | Out |
| --- | --- |
| `titleBarStyle: 'hiddenInset'` on macOS with inset traffic lights | Custom drawn window controls |
| Full-width title bar with drag / no-drag regions | Changing ⌘K / agent number shortcuts |
| Move sidebar header icons into the title bar | Session sharing |
| Centered bot pill that opens bot info | Linux/Windows frameless chrome |
| No activity-rail toggle | A right sidebar |

## Design

### Main process

- On `darwin`, `BrowserWindow` uses `titleBarStyle: 'hiddenInset'` and a `trafficLightPosition` that vertically centers the lights in `--size-topbar`.
- On Linux and Windows the OS keeps a normal frame; the same toolbar renders inside the client area.

### Renderer layout

```text
┌─ title bar (full width) ──────────────────────────────────────┐
│ [traffic] toggle search compose │  [avatar name]  │     more │
├─ sidebar ───────┬─ conversation ──────────────────────────────┤
```

- The assistant root is a column: title bar, then a row body (sidebar | workspace). There is no right sidebar.
- Title bar height is `--size-topbar`. On macOS the left control group starts at `--titlebar-traffic-inset` so it clears the traffic lights. Native fullscreen uses the normal `--space-3` left padding while the lights are hidden. Leaving fullscreen restores the traffic-light inset. The chip is centered within the workspace portion of the bar, with equal space reserved on either side for the right controls.
- The title bar above the sidebar uses the sidebar surface, and the workspace side fades downward. A 48px gradient at the open chat's top edge strengthens over the first 36px of scrolling and gently eases into the pane without shifting the toolbar or the main layout.
- The title bar is `-webkit-app-region: drag`. Buttons, the context chip, and menu triggers are `no-drag`.
- Sidebar no longer has a top icon row. Conversation no longer has its own top bar. The leading and trailing toolbar controls use the same 3px gap, which also defines their reserved space.
- Keyboard shortcuts stay on the panel: ⌘K / Ctrl+K opens the command palette; ⌘1–9 / Ctrl+1–9 select agents.

### Center chip

- For a bot conversation the avatar and name are one button. Rest uses the neutral `--bg-hover` fill, the radius is `--radius-full`, hover uses `--bg-active`, and pressed uses `--bg-secondary-active`. Clicking it opens Bot info.
- A team chip stays a static label. It does not open Bot info.

### Conversation menu

- At the right edge of the toolbar, a `more` button labelled "Conversation menu" opens Export, Library, and Artifacts. It is not an Actions menu and has no Share item.
- Export writes the open transcript as Markdown through the existing documents save dialog. Tool rows and blank text are left out.
- Library lists files shared in this chat. Artifacts lists this conversation's files and documents when the server supports `artifact.list`.

### Right actions

- The title bar has no activity toggle and no separate Bot info button. Bot info opens from the center pill.

## Security

No new IPC, tokens, or network surface. Drag regions are CSS only.

## Test plan

- Unit: `mainWindowOptions` sets `hiddenInset` + traffic light position on darwin and leaves them unset on linux.
- Unit: the title bar renders no Share entry and no Actions menu.
- Manual / screenshot: dark and light themes show the unified bar; sidebar has no duplicate icon row; drag and clicks work on macOS dogfood builds.
- Existing assistant tests and a11y lint still pass.

## Open questions

None for M1.
