export type KeyAction = 'back-tab' | 'copy' | 'paste' | 'find'

type KeyFields = Pick<
  KeyboardEvent,
  'type' | 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
>

/** Shift+Tab as a terminal sends it (CSI Z). ghostty-web 0.4.0 sends a plain tab. */
export const BACK_TAB = '\x1b[Z'

export function keyAction(event: KeyFields, mac: boolean): KeyAction | null {
  if (event.type !== 'keydown') return null
  const only = (ctrl: boolean, shift: boolean, meta: boolean) =>
    event.ctrlKey === ctrl && event.shiftKey === shift && event.metaKey === meta && !event.altKey
  if (event.key === 'Tab' && only(false, true, false)) return 'back-tab'
  if (event.code === 'KeyF' && (only(true, false, false) || (mac && only(false, false, true)))) {
    return 'find'
  }
  if (event.code === 'KeyC' && (only(true, true, false) || (mac && only(false, false, true)))) {
    return 'copy'
  }
  // Ctrl+Shift+V everywhere; Cmd+V on Mac. Ctrl+V alone stays for the shell.
  if (event.code === 'KeyV' && (only(true, true, false) || (mac && only(false, false, true)))) {
    return 'paste'
  }
  return null
}

export function wheelLines(event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>, rows: number): number {
  if (event.deltaMode === 1) return event.deltaY
  if (event.deltaMode === 2) return event.deltaY * rows
  return event.deltaY / 33
}
