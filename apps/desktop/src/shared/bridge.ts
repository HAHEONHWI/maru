import type { AgentAppearanceApi } from './agent-appearance'
import type { AppMenuApi } from './app-menu'
import type { ArtifactListApi } from './artifactList'
import type { ArtifactApi } from './artifacts'
import type { BrowserApi } from './browser'
import type { CleanupApi } from './cleanup'
import type { ClientPrefsApi } from './client-prefs'
import type { ClipboardApi } from './clipboard'
import type { RunsApi } from './runs'
import type { AssistantApi } from './assistant'
import type { ApprovalsApi } from './approvals'
import type { ConnectionApi } from './connection'
import type { LocalFilesApi } from './local-files'
import type { WorkersApi } from './jobs'
import type { MemoryApi } from './memory'
import type { DocumentsApi } from './documents'
import type { DiscordPresenceApi } from './discord-presence'
import type { NotificationsApi } from './notifications'
import type { PaneWindowsApi } from './pane-windows'
import type { ServerSettingsApi } from './server-settings'
import type { TaskModelsApi } from './task-models'
import type { ImportApi } from './import'
import type { LinuxDesktopApi } from './linux-desktop'
import type { MacComputerApi } from './mac-computer'
import type { ServerDevicesApi } from './server-devices'
import type { ServerConnectorsApi } from './server-connectors'
import type { SetupApi } from './setup'
import type { SubscriptionsApi } from './subscriptions'
import type { UpdaterApi } from './updater'
import type { UsageApi } from './usage'
import type { WorkspaceLayoutApi } from './workspace-layout'
import type { ResolvedTheme, WindowMaterial } from './window-material'

export interface MaruBridge {
  readonly platform: string
  readonly versions: {
    readonly electron: string
    readonly chrome: string
    readonly node: string
  }
  readonly runs: RunsApi
  readonly assistant: AssistantApi
  readonly approvals: ApprovalsApi
  readonly connection: ConnectionApi
  readonly memory: MemoryApi
  readonly workers: WorkersApi
  readonly subscriptions: SubscriptionsApi
  readonly agentAppearance: AgentAppearanceApi
  readonly clientPrefs: ClientPrefsApi
  readonly serverSettings: ServerSettingsApi
  /** Absent until the shell can ask the server for task models. */
  readonly taskModels?: TaskModelsApi
  readonly serverDevices: ServerDevicesApi
  readonly linuxDesktop: LinuxDesktopApi
  /** Absent until the shell can ask this Mac about computer use. */
  readonly macComputer?: MacComputerApi
  readonly import: ImportApi
  readonly serverConnectors: ServerConnectorsApi
  readonly cleanup: CleanupApi
  readonly setup: SetupApi
  readonly workspaceLayout: WorkspaceLayoutApi
  readonly paneWindows: PaneWindowsApi
  readonly browser: BrowserApi
  readonly appMenu: AppMenuApi
  /** The zoom of the whole window, as a factor where 1 is the normal size. */
  readonly zoom: { get(): number; set(factor: number): void }
  readonly localFiles: LocalFilesApi
  readonly artifacts: ArtifactApi
  /** Absent until the shell can ask the server for `artifact.list`. */
  readonly artifactList?: ArtifactListApi
  /** Absent until the shell can ask the server for `usage.list`. */
  readonly usage?: UsageApi
  readonly updater: UpdaterApi
  readonly notifications: NotificationsApi
  /** Absent in a browser preview. Hidden in the app until the Discord application id is set. */
  readonly discord?: DiscordPresenceApi
  readonly documents: DocumentsApi
  readonly clipboard: ClipboardApi
  setWindowMaterial(material: WindowMaterial, theme: ResolvedTheme): Promise<void>
}
