import { readdirSync, readFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'

const src = fileURLToPath(new URL('.', import.meta.url))
const specifier = 'electron'

function tsFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...tsFiles(path))
    else if (entry.name.endsWith('.ts')) found.push(path)
  }
  return found
}

function importsElectron(text: string): boolean {
  return (
    text.includes(`from "${specifier}"`) ||
    text.includes(`from '${specifier}'`) ||
    text.includes(`require("${specifier}")`) ||
    text.includes(`require('${specifier}')`)
  )
}

describe('electron boundary', () => {
  it('imports no electron module', () => {
    const hits = tsFiles(src)
      .filter((file) => importsElectron(readFileSync(file, 'utf8')))
      .map((file) => relative(src, file))
    expect(hits, hits.join('\n')).toEqual([])
  })
})
