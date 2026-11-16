import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { UpdateEligibility } from '../../shared/updater'
import { disableReason, updatesAllowed } from '../../shared/updater'

export type AppLike = {
  isPackaged: boolean
}

/**
 * Best-effort Developer ID check. Fail closed: any verify error means unsigned
 * for update purposes (local `dist:mac` without CSC, CI forks, etc.).
 * Prefer the `.app` bundle when `execPath` is `Maru.app/Contents/MacOS/Maru`.
 */
export function isMacAppCodeSigned(targetPath: string, exec = execFileSync): boolean {
  try {
    exec('codesign', ['--verify', '--deep', '--strict', targetPath], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** `…/Maru.app/Contents/MacOS/Maru` → `…/Maru.app`. */
export function macAppBundleFromExecPath(execPath: string): string {
  return resolve(execPath, '..', '..', '..')
}

export function readUpdateEligibility(
  app: AppLike,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
): UpdateEligibility {
  const isAppImage = typeof env.APPIMAGE === 'string' && env.APPIMAGE.length > 0
  const isCodeSigned =
    platform === 'darwin' && app.isPackaged
      ? isMacAppCodeSigned(macAppBundleFromExecPath(execPath))
      : false
  return {
    isPackaged: app.isPackaged,
    platform,
    isCodeSigned,
    isAppImage,
  }
}

export function initialDisabledStatus(eligibility: UpdateEligibility) {
  const reason = disableReason(eligibility)
  if (!reason) return null
  return { kind: 'disabled' as const, reason }
}

export { updatesAllowed }
