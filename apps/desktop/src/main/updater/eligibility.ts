import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { UpdateEligibility } from '../../shared/updater'
import { disableReason, updatesAllowed } from '../../shared/updater'

export type AppLike = {
  isPackaged: boolean
}

export function isMacAppCodeSigned(targetPath: string, exec = execFileSync): boolean {
  try {
    exec('codesign', ['--verify', '--deep', '--strict', targetPath], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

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
