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
- I want the current agent (avatar, name, and session title) centered like a pill I can open to switch chats.
- I want the Activity rail toggle on the right of the same bar.
- I do not want the same icons duplicated in the sidebar header.

## Scope

| In | Out |
| --- | --- |
| `titleBarStyle: 'hiddenInset'` on macOS with inset traffic lights | Custom drawn window controls |
| Full-width title bar with drag / no-drag regions | Changing ⌘K / agent number shortcuts |
| Move sidebar header icons into the title bar | Session sharing |
| Centered agent/session context chip (existing chat switcher) | Linux/Windows frameless chrome |
| Activity rail toggle | |

## Design

### Main process

- On `darwin`, `BrowserWindow` uses `titleBarStyle: 'hiddenInset'` and a `trafficLightPosition` that vertically centers the lights in `--size-topbar`.
- On Linux and Windows the OS keeps a normal frame; the same toolbar renders inside the client area.

### Renderer layout

```text
┌─ title bar (full width) ──────────────────────────────────────┐
│ [traffic] toggle search compose │  [avatar name · title]  │ ▥ │
├─ sidebar ───────┬─ conversation ──────────────┬─ right rail ──┤
```

- The assistant root is a column: title bar, then a row body (sidebar | conversation | rail).
- Title bar height is `--size-topbar`. On macOS the left padding is `--titlebar-traffic-inset` so controls clear the traffic lights.
- The title bar is `-webkit-app-region: drag`. Buttons, the context chip, and menu triggers are `no-drag`.
- Sidebar no longer has a top icon row. Conversation no longer has its own top bar.
- Keyboard shortcuts stay on the panel: ⌘K / Ctrl+K opens the command palette; ⌘1–9 / Ctrl+1–9 select agents.

### Center chip

- Same chat switcher as before (Radix DropdownMenu): avatar, agent name (or Briefings), optional session title, chevron.
- Menu: New chat / All briefings, then the agent’s (or briefing) sessions.

### Conversation menu

- After the context chip, a `more` button labelled "Conversation menu" opens Export, Library, and Artifacts. It is not an Actions menu and has no Share item.
- Export writes the open transcript as Markdown through the existing documents save dialog. Tool rows and blank text are left out.
- Library lists files shared in this chat. Artifacts lists this conversation's files and documents when the server supports `artifact.list`.

### Right actions

- Activity panel toggle (`panelRight`), same store action as before.

## Security

No new IPC, tokens, or network surface. Drag regions are CSS only.

## Test plan

- Unit: `mainWindowOptions` sets `hiddenInset` + traffic light position on darwin and leaves them unset on linux.
- Unit: the title bar renders no Share entry and no Actions menu.
- Manual / screenshot: dark and light themes show the unified bar; sidebar has no duplicate icon row; drag and clicks work on macOS dogfood builds.
- Existing assistant tests and a11y lint still pass.

## Open questions

None for M1.
