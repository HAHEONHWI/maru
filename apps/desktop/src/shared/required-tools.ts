/**
 * Shared host-tool catalog for the one-line installer and Settings → Setup check.
 * Spec 0022 / issue #244. Keep install.sh package commands in sync (see required-tools.test.ts).
 */

export type ToolId = 'tmux' | 'libfuse2' | 'claude-code' | 'cursor'

export type ToolLevel = 'required' | 'optional'

export type HostOs = 'darwin' | 'linux' | 'windows' | 'unknown'

export type PackageManager = 'brew' | 'apt' | 'dnf' | 'pacman' | 'zypper' | 'none'

export type ToolDetect =
  { readonly kind: 'bin'; readonly name: string } | { readonly kind: 'libfuse2' }

export interface ToolInstallRecipes {
  readonly brew?: string
  readonly apt?: string
  readonly dnf?: string
  readonly pacman?: string
  readonly zypper?: string
  /** Used when no package manager recipe applies (optional CLIs). */
  readonly other?: string
}

export interface RequiredTool {
  readonly id: ToolId
  readonly label: string
  readonly why: string
  readonly level: ToolLevel
  readonly platforms: readonly HostOs[]
  readonly detect: ToolDetect
  readonly install: ToolInstallRecipes
}

/** Official Homebrew bootstrap; printed only, never run by Maru. */
export const HOMEBREW_INSTALL_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

export const REQUIRED_TOOLS: readonly RequiredTool[] = [
  {
    id: 'tmux',
    label: 'tmux',
    why: 'Runs and lasting terminals need a tmux session on the host.',
    level: 'required',
    platforms: ['darwin', 'linux'],
    detect: { kind: 'bin', name: 'tmux' },
    install: {
      brew: 'brew install tmux',
      apt: 'sudo apt-get install -y tmux',
      dnf: 'sudo dnf install -y tmux',
      pacman: 'sudo pacman -S --noconfirm tmux',
      zypper: 'sudo zypper install -y tmux',
    },
  },
  {
    id: 'libfuse2',
    label: 'libfuse2',
    why: 'Linux AppImage needs libfuse.so.2 unless Maru extracted the image.',
    level: 'required',
    platforms: ['linux'],
    detect: { kind: 'libfuse2' },
    install: {
      apt: 'sudo apt-get install -y libfuse2t64 || sudo apt-get install -y libfuse2',
      dnf: 'sudo dnf install -y fuse',
      pacman: 'sudo pacman -S --noconfirm fuse2',
      zypper: 'sudo zypper install -y libfuse2',
    },
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    why: 'Optional run engine on that host.',
    level: 'optional',
    platforms: ['darwin', 'linux'],
    detect: { kind: 'bin', name: 'claude' },
    install: {
      other: 'curl -fsSL https://claude.ai/install.sh | bash',
    },
  },
  {
    id: 'cursor',
    label: 'Cursor CLI',
    why: 'Optional run engine on that host.',
    level: 'optional',
    platforms: ['darwin', 'linux'],
    detect: { kind: 'bin', name: 'cursor-agent' },
    install: {
      other: 'curl https://cursor.com/install -fsS | bash',
    },
  },
]

export function toolById(id: ToolId): RequiredTool | undefined {
  return REQUIRED_TOOLS.find((tool) => tool.id === id)
}

export function toolsForOs(os: HostOs): readonly RequiredTool[] {
  return REQUIRED_TOOLS.filter((tool) => tool.platforms.includes(os))
}

export function parseHostOs(unameS: string): HostOs {
  const value = unameS.trim().toLowerCase()
  if (value === 'darwin') return 'darwin'
  if (value === 'linux') return 'linux'
  if (value.startsWith('mingw') || value.startsWith('msys') || value === 'windows_nt') {
    return 'windows'
  }
  return 'unknown'
}

export function parsePackageManager(raw: string): PackageManager {
  const value = raw.trim().toLowerCase()
  if (value === 'brew' || value === 'homebrew') return 'brew'
  if (value === 'apt' || value === 'apt-get') return 'apt'
  if (value === 'dnf' || value === 'yum') return 'dnf'
  if (value === 'pacman') return 'pacman'
  if (value === 'zypper') return 'zypper'
  return 'none'
}

/** Pick the install command for a tool on this host, or null when none applies. */
export function installCommandFor(
  tool: RequiredTool,
  os: HostOs,
  pkg: PackageManager,
): string | null {
  if (!tool.platforms.includes(os)) return null
  if (pkg === 'brew' && tool.install.brew) return tool.install.brew
  if (pkg === 'apt' && tool.install.apt) return tool.install.apt
  if (pkg === 'dnf' && tool.install.dnf) return tool.install.dnf
  if (pkg === 'pacman' && tool.install.pacman) return tool.install.pacman
  if (pkg === 'zypper' && tool.install.zypper) return tool.install.zypper
  return tool.install.other ?? null
}

export interface ToolPresence {
  readonly id: ToolId
  readonly present: boolean
}

/**
 * Probe script for Setup check. Prints:
 *   os <darwin|linux|…>
 *   pkg <brew|apt|dnf|pacman|zypper|none>
 *   tool <id> present|missing
 */
export function setupProbeScript(): string {
  const bins = REQUIRED_TOOLS.filter((tool) => tool.detect.kind === 'bin').map((tool) => {
    const name = tool.detect.kind === 'bin' ? tool.detect.name : ''
    return `if command -v ${shellToken(name)} >/dev/null 2>&1; then echo 'tool ${tool.id} present'; else echo 'tool ${tool.id} missing'; fi`
  })
  return `set -u
PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"; export PATH
os=$(uname -s 2>/dev/null || echo unknown)
echo "os $os"
pkg=none
case "$(uname -s 2>/dev/null || true)" in
  Darwin)
    if command -v brew >/dev/null 2>&1; then pkg=brew; fi
    ;;
  Linux)
    if command -v apt-get >/dev/null 2>&1; then pkg=apt
    elif command -v dnf >/dev/null 2>&1; then pkg=dnf
    elif command -v yum >/dev/null 2>&1; then pkg=dnf
    elif command -v pacman >/dev/null 2>&1; then pkg=pacman
    elif command -v zypper >/dev/null 2>&1; then pkg=zypper
    fi
    ;;
esac
echo "pkg $pkg"
${bins.join('\n')}
if command -v ldconfig >/dev/null 2>&1 && ldconfig -p 2>/dev/null | grep -E 'libfuse\\.so\\.2($| )' >/dev/null 2>&1; then
  echo 'tool libfuse2 present'
elif [ -e /lib/libfuse.so.2 ] || [ -e /lib64/libfuse.so.2 ] || [ -e /usr/lib/libfuse.so.2 ] || [ -e /usr/lib64/libfuse.so.2 ] || [ -e /lib/x86_64-linux-gnu/libfuse.so.2 ] || [ -e /usr/lib/x86_64-linux-gnu/libfuse.so.2 ] || [ -e /lib/aarch64-linux-gnu/libfuse.so.2 ] || [ -e /usr/lib/aarch64-linux-gnu/libfuse.so.2 ]; then
  echo 'tool libfuse2 present'
else
  echo 'tool libfuse2 missing'
fi
exit 0
`
}

function shellToken(value: string): string {
  return /^[A-Za-z0-9._/=:@%+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

export interface SetupProbeResult {
  readonly os: HostOs
  readonly packageManager: PackageManager
  readonly tools: Readonly<Record<ToolId, boolean>>
  readonly problem: string | null
}

const EMPTY_TOOLS: Record<ToolId, boolean> = {
  tmux: false,
  libfuse2: false,
  'claude-code': false,
  cursor: false,
}

export function parseSetupProbe(stdout: string, problem: string | null = null): SetupProbeResult {
  const tools: Record<ToolId, boolean> = { ...EMPTY_TOOLS }
  let os: HostOs = 'unknown'
  let packageManager: PackageManager = 'none'
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const [tag, a = '', b = ''] = line.split(/\s+/)
    if (tag === 'os') os = parseHostOs(a)
    else if (tag === 'pkg') packageManager = parsePackageManager(a)
    else if (tag === 'tool' && (b === 'present' || b === 'missing')) {
      if (a === 'tmux' || a === 'libfuse2' || a === 'claude-code' || a === 'cursor') {
        tools[a] = b === 'present'
      }
    }
  }
  return { os, packageManager, tools, problem }
}

export interface SetupToolRow {
  readonly tool: RequiredTool
  readonly present: boolean
  readonly command: string | null
  /** When brew is missing on macOS for a brew-only package tool. */
  readonly needsHomebrew: boolean
}

export function setupRowsFor(probe: SetupProbeResult): readonly SetupToolRow[] {
  return toolsForOs(probe.os).map((tool) => {
    const present = probe.tools[tool.id] === true
    const needsHomebrew =
      probe.os === 'darwin' &&
      probe.packageManager === 'none' &&
      Boolean(tool.install.brew) &&
      !tool.install.other
    const command = needsHomebrew ? null : installCommandFor(tool, probe.os, probe.packageManager)
    return { tool, present, command, needsHomebrew }
  })
}

export function missingRequired(probe: SetupProbeResult): readonly RequiredTool[] {
  return setupRowsFor(probe)
    .filter((row) => row.tool.level === 'required' && !row.present)
    .map((row) => row.tool)
}
