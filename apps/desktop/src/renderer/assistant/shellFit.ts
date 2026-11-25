export const RAIL_CHAT_MIN = 240

/** The right sidebar is gone. A layout that saved it open still draws no rail. */
export function shellRailOpen(_savedOpen: boolean): boolean {
  return false
}

export type ShellFitInput = {
  windowWidth: number
  sidebarWidth: number
  railWidth: number
  railOpen: boolean
  userCollapsed: boolean
}

export function sidebarFoldsForOpenRail(input: ShellFitInput): boolean {
  if (!input.railOpen || input.userCollapsed) return false
  // jsdom and the first tick before layout report 0. That is not a narrow window.
  if (input.windowWidth <= 0) return false
  return input.windowWidth < input.sidebarWidth + input.railWidth + RAIL_CHAT_MIN
}

export type SidebarToggle = 'toggle' | 'expand-and-close-rail'

export function sidebarToggleAction(input: ShellFitInput): SidebarToggle {
  const visuallyCollapsed = input.userCollapsed || sidebarFoldsForOpenRail(input)
  const expandedWouldCover =
    input.windowWidth > 0 &&
    input.railOpen &&
    input.windowWidth < input.sidebarWidth + input.railWidth + RAIL_CHAT_MIN
  if (visuallyCollapsed && expandedWouldCover) return 'expand-and-close-rail'
  return 'toggle'
}
