import type { Ghostty } from 'ghostty-web'

/**
 * One Ghostty instance per terminal. ghostty-web 0.4.0 stalls a shared
 * instance on the next resize after a terminal that held wide or emoji cells
 * is freed. The WASM module is still compiled once per window.
 */
export interface GhosttyEngine {
  load(): Promise<Ghostty>
  create(instance: WebAssembly.Instance): Ghostty
}

const WASM_IMPORTS: WebAssembly.Imports = {
  env: {
    log() {
      // The stock loader logs through the instance memory. That memory does
      // not exist until instantiate returns, so a fresh instance stays quiet.
    },
  },
}

export function createGhosttyLoader(engine: GhosttyEngine): {
  preload(): Promise<void>
  load(): Promise<Ghostty>
} {
  let started: Promise<void> | null = null
  let compiled: WebAssembly.Module | null = null

  function preload(): Promise<void> {
    started ??= captureCompiledModule(() => engine.load())
      .then((module) => {
        compiled = module
      })
      .catch(() => {
        compiled = null
      })
    return started
  }

  async function load(): Promise<Ghostty> {
    await preload()
    if (compiled) {
      try {
        const instance = await WebAssembly.instantiate(compiled, WASM_IMPORTS)
        return engine.create(instance)
      } catch {
        compiled = null
      }
    }
    return engine.load()
  }

  return { preload, load }
}

async function captureCompiledModule(
  load: () => Promise<unknown>,
): Promise<WebAssembly.Module | null> {
  const original = WebAssembly.compile
  let captured: Promise<WebAssembly.Module> | null = null
  const patched = ((bytes: BufferSource) => {
    const compiled = original.call(WebAssembly, bytes)
    captured = Promise.resolve(compiled)
    WebAssembly.compile = original
    return compiled
  }) as typeof WebAssembly.compile
  WebAssembly.compile = patched
  try {
    await load()
  } finally {
    WebAssembly.compile = original
  }
  return captured ? await captured : null
}

type GhosttyCtor = new (instance: WebAssembly.Instance) => Ghostty

let shared: ReturnType<typeof createGhosttyLoader> | null = null

function sharedLoader(): ReturnType<typeof createGhosttyLoader> {
  if (shared) return shared
  let Ctor: GhosttyCtor | null = null
  shared = createGhosttyLoader({
    async load() {
      const { Ghostty } = await import('ghostty-web')
      Ctor = Ghostty
      return Ghostty.load()
    },
    create(instance) {
      if (!Ctor) throw new Error('Ghostty is not loaded.')
      return new Ctor(instance)
    },
  })
  return shared
}

/** Compile the Ghostty WASM module once for this window. Safe to call again. */
export function preloadGhosttyModule(): Promise<void> {
  return sharedLoader().preload()
}

/** A new WASM instance. The module compile is shared with {@link preloadGhosttyModule}. */
export function loadGhosttyInstance(): Promise<Ghostty> {
  return sharedLoader().load()
}
