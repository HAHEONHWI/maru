# 0010. Agent appearance

- Status: ready
- Milestone: M1
- Issue: #69
- Related: [PRODUCT.md](../PRODUCT.md) §5, [DESIGN.md](../../DESIGN.md), spec [0001](0001-assistant-panel.md)

## Goal

Each agent shows a friendly avatar icon and color instead of an emoji on a dark circle. The user can pick the avatar, color, and display name locally. Defaults come from the agent id so a fresh install still looks varied.

## User stories

- I want agent tiles to look like soft character faces with a color, not emoji badges.
- I want to rename an agent in the panel without changing the Gateway config.
- I want the same look in the tile grid, recent list, title bar pill, chat header, and ⌘K.

## Scope

| In                                                               | Out                                                |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| Twelve SVG avatar shapes and eleven color choices               | Syncing appearance to the Gateway or other devices |
| Local overrides in main-process `agent-appearance.json`          | Creating or deleting agents                        |
| Edit agent dialog (avatar, color, display name)                  | Editing Gateway emoji or workspace files           |
| Context menu / right-click on a tile; edit from the agent header | Custom image uploads                               |

## Design

### Data

Per-agent override (optional fields):

```ts
type AgentAppearanceOverride = {
  avatarId?: AvatarId;
  colorSlot?: number; // 1..11
  displayName?: string; // trimmed; empty clears the override
};
```

File: `userData/agent-appearance.json` → `{ "agents": { "<agentId>": AgentAppearanceOverride } }`.

Resolved appearance for display:

- `avatarId` and `colorSlot` from the override, else a stable hash of the agent id. Defaults use the original ten color slots. Orange (`#EE7C37`, slot 11) is an explicit choice.
- `displayName` from the override when non-empty, else the agent name.

The roster `emoji` field is no longer shown on agent avatars.

### IPC

Main owns the file. The renderer never writes it.

| Channel                    | Direction | Payload                                |
| -------------------------- | --------- | -------------------------------------- |
| `agent-appearance:get`     | invoke    | → full map                             |
| `agent-appearance:set`     | invoke    | agent id + override or `null` to clear |
| `agent-appearance:changed` | push      | full map after each write              |

### UI

- **Avatar**: one of twelve base silhouettes with two oval eyes (`bot-avatars/avatar-NN.svg`, traced from owner-approved Grok artwork). The palette slot fills the body; the eyes are that colour mixed with 55% black. No background tile or resting ring. A running turn may add a temporary ring around the box (spec 0018). Ids from the first avatar set (`plain`, `spects`, …) are parsed into the closest new shape, so saved overrides keep working.
- **Edit agent**: Radix Dialog opened from the tile context menu (right-click / long-press menu) or Bot info. Preview, name field, avatar grid, color swatches, Save / Reset.
- Same resolved name and avatar everywhere the agent appears. The larger bot information avatar adds body lighting, eye reflections, cheek marks, and idle motion. Its eyes follow a nearby pointer. It stays still when reduced motion is requested.

### Security

Overrides are non-secret display preferences. Validate avatar id, color slot range, and a short display-name length on the main process before writing.

## Test plan

- Parse and reject bad JSON / unknown avatar ids / out-of-range colors.
- Defaults are stable for a given agent id.
- Store round-trips and clears an override.
- Avatar component renders the chosen icon and color; display name override wins over the agent name.
