/**
 * When the open right rail floats (viewport under 1100px), the chat has to
 * keep a readable column beside it. This matches `--pane-min-width`.
 */
export const RAIL_CHAT_MIN = 240

export type ShellFitInput = {
  windowWidth: number
  sidebarWidth: number
  railWidth: number
  railOpen: boolean
  userCollapsed: boolean
}

/**
 * Fold the sidebar to the avatar rail when an expanded sidebar, the open
 * rail, and a readable chat cannot share the window. Otherwise the floating
 * rail covers the chat title and the Workers dock.
 */
export function sidebarFoldsForOpenRail(input: ShellFitInput): boolean {
  if (!input.railOpen || input.userCollapsed) return false
  // jsdom and the first tick before layout report 0. That is not a narrow window.
  if (input.windowWidth <= 0) return false
  return input.windowWidth < input.sidebarWidth + input.railWidth + RAIL_CHAT_MIN
}

export type SidebarToggle = 'toggle' | 'expand-and-close-rail'

/**
 * Expanding the sidebar while the rail is open on a narrow window would put
 * the chat back under the rail. Close the rail instead so the roster can expand.
 */
export function sidebarToggleAction(input: ShellFitInput): SidebarToggle {
  const visuallyCollapsed = input.userCollapsed || sidebarFoldsForOpenRail(input)
  const expandedWouldCover =
    input.windowWidth > 0 &&
    input.railOpen &&
    input.windowWidth < input.sidebarWidth + input.railWidth + RAIL_CHAT_MIN
  if (visuallyCollapsed && expandedWouldCover) return 'expand-and-close-rail'
  return 'toggle'
}
