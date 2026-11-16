import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Best-effort label for "Open in Aside" (spec 0013). Falls back to "browser". */
export async function readDefaultBrowserName(
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  try {
    if (platform === 'darwin') {
      const { stdout } = await execFileAsync('defaults', [
        'read',
        'com.apple.LaunchServices/com.apple.launchservices.secure',
        'LSHandlers',
      ])
      // Prefer a common handler id when present; otherwise Safari.
      if (/google\.chrome/i.test(stdout)) return 'Chrome'
      if (/company\.thebrowser\.Browser|brave/i.test(stdout)) return 'Brave'
      if (/firefox/i.test(stdout)) return 'Firefox'
      if (/safari/i.test(stdout)) return 'Safari'
      return 'Safari'
    }
    if (platform === 'linux') {
      const { stdout } = await execFileAsync('xdg-settings', ['get', 'default-web-browser'])
      const id = stdout.trim().toLowerCase()
      if (id.includes('chrome')) return 'Chrome'
      if (id.includes('firefox')) return 'Firefox'
      if (id.includes('brave')) return 'Brave'
      if (id.includes('chromium')) return 'Chromium'
      const base = id.replace(/\.desktop$/i, '')
      return base ? base : 'browser'
    }
    if (platform === 'win32') return 'browser'
  } catch {
    // fall through
  }
  return 'browser'
}
