import type { BrowserWindow, Clipboard, IpcMain, IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import {
  HOMEBREW_INSTALL_COMMAND,
  installCommandFor,
  missingRequired,
  parseSetupProbe,
  REQUIRED_TOOLS,
  setupProbeScript,
  setupRowsFor,
  type HostOs,
  type PackageManager,
} from '../../shared/required-tools'
import {
  LOCAL_LOCATION,
  parseLocationId,
  sshLocation,
  type WorkspacesSettings,
} from '../../shared/runs'
import {
  SETUP_CHANNELS,
  toSetupToolRowView,
  type SetupInstallInput,
  type SetupInstallResult,
  type SetupLocationView,
  type SetupSnapshot,
} from '../../shared/setup'
import { resolveLoginPath } from '../runs/login-env'
import type { WorkspacesStore } from '../runs/settings'
import { createLocalExec, type ShellExec } from '../runs/shell'
import { createLocalSource, createSshSource, type RunsSource } from '../runs/source'
import { createSshExec } from '../runs/ssh'
import { createTmux } from '../runs/tmux'
import type { SetupPrefsStore } from './prefs'

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000
const COPY_MAX_CHARS = 16 * 1024

export interface SetupIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>
  readonly clipboard: Pick<Clipboard, 'writeText'>
  readonly workspaces: WorkspacesStore
  readonly prefs: SetupPrefsStore
  readonly userData: string
  readonly env?: NodeJS.ProcessEnv
}

function createSources(
  settings: WorkspacesSettings,
  env: NodeJS.ProcessEnv,
  socketDir: string,
): RunsSource[] {
  const tmux = createTmux(env)
  const exec = createLocalExec(env)
  return [
    createLocalSource(settings.local, { tmux, exec, shell: env['SHELL'] }),
    ...settings.remotes.map((remote) => createSshSource(remote, socketDir)),
  ]
}

function allowedCommand(command: string, os: HostOs, pkg: PackageManager): boolean {
  const trimmed = command.trim()
  if (!trimmed || trimmed === HOMEBREW_INSTALL_COMMAND) return false
  for (const tool of REQUIRED_TOOLS) {
    const recipe = installCommandFor(tool, os, pkg)
    if (recipe && recipe === trimmed) return true
    if (tool.install.other && tool.install.other === trimmed) return true
  }
  return false
}

async function probeSource(source: RunsSource): Promise<SetupLocationView> {
  const result = await source.exec('sh -s', setupProbeScript())
  const probe = result.ok
    ? parseSetupProbe(result.stdout)
    : parseSetupProbe(result.stdout, result.problem)
  return {
    location: source.location.id,
    label: source.location.label,
    probe,
    rows: setupRowsFor(probe).map(toSetupToolRowView),
  }
}

function installExec(
  settings: WorkspacesSettings,
  locationId: string,
  env: NodeJS.ProcessEnv,
  socketDir: string,
): ShellExec | null {
  if (locationId === LOCAL_LOCATION) return createLocalExec(env, INSTALL_TIMEOUT_MS)
  const remote = settings.remotes.find((entry) => sshLocation(entry.host) === locationId)
  if (!remote) return null
  return createSshExec({ host: remote.host, socketDir }, INSTALL_TIMEOUT_MS)
}

export function registerSetupIpc({
  window,
  deps,
}: {
  window: Pick<BrowserWindow, 'webContents'>
  deps: SetupIpcDeps
}): () => void {
  const { ipcMain } = deps
  const contents = window.webContents
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === contents && event.senderFrame === contents.mainFrame

  const env: NodeJS.ProcessEnv = { ...(deps.env ?? process.env) }
  const socketDir = join(deps.userData, 'ssh')
  const ready = resolveLoginPath(env).then((path) => {
    env['PATH'] = path
  })

  const handled: string[] = []
  function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      await ready
      return fn(...args)
    })
    handled.push(channel)
  }

  handle(SETUP_CHANNELS.snapshot, async (): Promise<SetupSnapshot> => {
    const { settings } = await deps.workspaces.load()
    const sources = createSources(settings, env, socketDir)
    const locations = await Promise.all(sources.map((source) => probeSource(source)))
    const local = locations.find((entry) => entry.location === LOCAL_LOCATION)
    const prefs = deps.prefs.load()
    const needsAttention = local ? missingRequired(local.probe).length > 0 : false
    return {
      locations,
      homebrewInstallCommand: HOMEBREW_INSTALL_COMMAND,
      openOnLaunch: needsAttention && prefs.dismissedAt === null,
    }
  })

  handle(SETUP_CHANNELS.install, async (raw): Promise<SetupInstallResult> => {
    const input = raw as SetupInstallInput
    const location = parseLocationId(input?.location)
    if (!location) return { ok: false, reason: 'Unknown location.' }
    const command = typeof input?.command === 'string' ? input.command.trim() : ''
    if (!command) return { ok: false, reason: 'Missing install command.' }
    if (command.length > COPY_MAX_CHARS) return { ok: false, reason: 'Command is too long.' }

    const { settings } = await deps.workspaces.load()
    const sources = createSources(settings, env, socketDir)
    const source = sources.find((entry) => entry.location.id === location)
    if (!source) return { ok: false, reason: 'That location is not configured.' }

    const probed = await probeSource(source)
    if (probed.probe.problem) {
      return { ok: false, reason: probed.probe.problem }
    }
    if (!allowedCommand(command, probed.probe.os, probed.probe.packageManager)) {
      return { ok: false, reason: 'That install command is not in the Setup check catalog.' }
    }

    const exec = installExec(settings, location, env, socketDir)
    if (!exec) return { ok: false, reason: 'That location is not configured.' }

    const result = await exec(command)
    if (!result.ok) {
      return {
        ok: false,
        reason: result.problem || `Install failed on ${source.location.label}.`,
      }
    }
    return { ok: true, stdout: result.stdout }
  })

  handle(SETUP_CHANNELS.dismiss, () => {
    deps.prefs.save({ dismissedAt: Date.now() })
  })

  handle(SETUP_CHANNELS.copy, (raw) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > COPY_MAX_CHARS) {
      throw new Error('Nothing to copy.')
    }
    deps.clipboard.writeText(raw)
  })

  return () => {
    for (const channel of handled) ipcMain.removeHandler(channel)
  }
}
