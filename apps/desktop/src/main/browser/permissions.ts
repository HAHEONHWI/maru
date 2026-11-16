/** Permissions allowed for the maru-browser partition (spec 0013). */

const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write', 'persistent-storage'])

export function isBrowserPermissionAllowed(permission: string): boolean {
  return ALLOWED.has(permission)
}
