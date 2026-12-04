import type { Move } from '@chaeyn/maru-protocol'
import type {
  MainDeviceCheck,
  MainDeviceView,
  ServerDevice,
  ServerDevicesApi,
  ServerDevicesSnapshot,
} from '../../shared/server-devices'

export type FakeDevicesMode =
  | 'ready'
  | 'blocked'
  | 'moving'
  | 'reconnect-failed'
  | 'moved'
  | 'moved-far'
  | 'computer'
  | 'computer-ready'

const AT = '2026-01-02T03:04:05.000Z'

const row = (patch: Partial<ServerDevice> & Pick<ServerDevice, 'id' | 'kind' | 'name'>) => ({
  sshAlias: null,
  pairedAt: AT,
  lastSeenAt: AT,
  online: true,
  self: false,
  ...patch,
})

const DEVICES: readonly ServerDevice[] = [
  row({ id: 'dev-primary', kind: 'primary', name: 'Home server' }),
  row({ id: 'dev-gpu', kind: 'ssh', name: 'GPU box', sshAlias: 'gpu-box' }),
  row({ id: 'dev-laptop', kind: 'joined', name: 'Laptop' }),
  row({ id: 'dev-app', kind: 'client', name: 'Maru (desktop)', self: true }),
]

const CHECK: MainDeviceCheck = {
  blockers: [],
  notes: [
    'The app on Laptop does not follow by itself. It asks once before it switches.',
    'GPU box is reached from the new main device after the move.',
  ],
  signIns: [
    {
      name: 'claude',
      source: { version: '2.1.0', signedIn: true },
      target: { version: '2.1.0', signedIn: false },
      signInAfter: true,
    },
    {
      name: 'codex',
      source: { version: '0.40.0', signedIn: true },
      target: { version: '0.40.0', signedIn: true },
      signInAfter: false,
    },
  ],
  secrets: { carry: false, lost: ['Model account OpenAI key', 'Connection GitHub', 'Hook deploy'] },
}

const BLOCKED: MainDeviceCheck = {
  ...CHECK,
  blockers: [
    { on: 'source', text: 'Turn 4f2a… is running. Wait for it or stop it.' },
    { on: 'target', text: 'tmux on GPU box is 3.0. Maru needs 3.2 or newer.' },
  ],
}

function moveOf(phase: Move['phase']): Move {
  return {
    id: 'move-1',
    target: { device: 'dev-gpu', name: 'GPU box' },
    reach: { kind: 'ssh', host: 'gpu-box', port: 8787 },
    phase,
    startedAt: AT,
    handedOverAt: phase === 'handed-over' ? AT : null,
    keepUntil: phase === 'handed-over' ? '2026-01-09T03:04:05.000Z' : null,
    reason: null,
  }
}

export function createFakeDevices(mode: FakeDevicesMode): ServerDevicesApi {
  const listeners = new Set<(snapshot: ServerDevicesSnapshot) => void>()
  let granted = mode === 'computer-ready'
  const after = mode === 'moved' || mode === 'moved-far'
  let main: MainDeviceView = {
    reach: { kind: 'address', url: 'wss://maru-home-primary.example.com:8443' },
    previous:
      mode === 'moved'
        ? { kind: 'address', url: 'ws://127.0.0.1:8787' }
        : mode === 'moved-far'
          ? { kind: 'address', url: 'wss://maru.example.com' }
          : null,
    handover: after
      ? { device: 'dev-laptop', name: 'Laptop', at: AT, keepUntil: '2099-01-09T03:04:05.000Z' }
      : null,
    move: null,
  }
  const snapshot = (): ServerDevicesSnapshot => ({ state: 'ready', devices: DEVICES, main })
  const push = (move: Move | null) => {
    main = { ...main, move }
    for (const listener of listeners) listener(snapshot())
  }
  return {
    snapshot: async () => snapshot(),
    add: async () => ({ ok: true }),
    rename: async () => ({ ok: true }),
    revoke: async () => ({ ok: true }),
    check: async () => ({ ok: true, check: mode === 'blocked' ? BLOCKED : CHECK }),
    async move() {
      push(moveOf('locked'))
      setTimeout(() => push(moveOf('carried')), 30)
      if (mode !== 'moving') setTimeout(() => push(moveOf('handed-over')), 60)
      return { ok: true, move: moveOf('locked') }
    },
    reconnect: async () =>
      mode === 'reconnect-failed'
        ? { ok: false, error: 'ssh to gpu-box did not open within 20 s.' }
        : { ok: true },
    tally: async () => ({
      ok: true,
      tally: {
        bots: [
          { id: 'bot-ops', name: 'Ops' },
          { id: 'bot-notes', name: 'Notes' },
        ],
        conversations: 6,
        routines: 3,
        skills: 4,
      },
    }),
    test: async () => ({ ok: true, reply: 'Hello from GPU box. Everything is here.' }),
    computer: async (device) => ({
      ok: true,
      installed: device === 'dev-laptop' && (mode === 'computer' || mode === 'computer-ready'),
      version: '0.62.1',
      pinned: true,
      accessibility: 'granted',
      screenRecording: granted ? 'granted' : 'denied',
      reason: null,
    }),
    grant: async () => {
      granted = true
      return { ok: true, text: 'permissions guide started' }
    },
    oldMain: async (action) =>
      mode === 'moved-far'
        ? { state: 'manual', command: `maru primary ${action}` }
        : { state: 'done' },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function fakeDevicesMode(query: URLSearchParams): FakeDevicesMode | null {
  const wanted = query.get('fakeDevices')
  return wanted === 'ready' ||
    wanted === 'blocked' ||
    wanted === 'moving' ||
    wanted === 'reconnect-failed' ||
    wanted === 'moved' ||
    wanted === 'moved-far' ||
    wanted === 'computer' ||
    wanted === 'computer-ready'
    ? wanted
    : null
}
