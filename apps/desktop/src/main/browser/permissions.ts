/**
 * Permissions allowed for the maru-browser partition (spec 0013).
 * Passkeys / WebAuthn (`publickey-credentials-get` / `create`) stay denied:
 * common http(s) logins work without them; allow only if a needed login fails.
 */

const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write', 'persistent-storage'])

export function isBrowserPermissionAllowed(permission: string): boolean {
  return ALLOWED.has(permission)
}
