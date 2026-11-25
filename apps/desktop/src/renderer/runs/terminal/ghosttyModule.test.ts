/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import type { Ghostty } from 'ghostty-web'
import { createGhosttyLoader, type GhosttyEngine } from './ghosttyModule'

const wasm = readFileSync(createRequire(import.meta.url).resolve('ghostty-web/ghostty-vt.wasm'))

describe('createGhosttyLoader', () => {
  it('compiles once and builds a new instance per terminal', async () => {
    let loads = 0
    const engine: GhosttyEngine = {
      async load() {
        loads += 1
        await WebAssembly.compile(wasm)
        return { kind: 'discarded' } as unknown as Ghostty
      },
      create(instance) {
        return { kind: 'instance', memory: instance.exports['memory'] } as unknown as Ghostty
      },
    }
    const loader = createGhosttyLoader(engine)
    await loader.preload()
    const first = (await loader.load()) as unknown as { memory: WebAssembly.Memory }
    const second = (await loader.load()) as unknown as { memory: WebAssembly.Memory }
    expect(loads).toBe(1)
    expect(first.memory).toBeInstanceOf(WebAssembly.Memory)
    expect(second.memory).not.toBe(first.memory)
  })

  it('falls back to a full load when the module was not compiled', async () => {
    let loads = 0
    const engine: GhosttyEngine = {
      async load() {
        loads += 1
        return { kind: 'load', n: loads } as unknown as Ghostty
      },
      create() {
        throw new Error('no compiled module')
      },
    }
    const loader = createGhosttyLoader(engine)
    await loader.preload()
    await expect(loader.load()).resolves.toMatchObject({ kind: 'load', n: 2 })
    expect(loads).toBe(2)
  })
})
