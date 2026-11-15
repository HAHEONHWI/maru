#!/usr/bin/env node
/**
 * Copy the newest versioned macOS DMG to the stable install name and write
 * a SHA-256 checksum in `shasum -a 256` form (`<hash>  <file>`).
 */
import { createHash } from 'node:crypto'
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const STABLE = 'Maru-mac-arm64.dmg'
const releaseDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'release')

const candidates = readdirSync(releaseDir)
  .filter((name) => name.endsWith('.dmg') && name !== STABLE)
  .map((name) => ({ name, mtimeMs: statSync(join(releaseDir, name)).mtimeMs }))
  .sort((a, b) => b.mtimeMs - a.mtimeMs)

if (candidates.length === 0) {
  console.error(`No versioned .dmg found under ${releaseDir}`)
  process.exit(1)
}

const source = join(releaseDir, candidates[0].name)
const dest = join(releaseDir, STABLE)
copyFileSync(source, dest)

const hash = createHash('sha256').update(readFileSync(dest)).digest('hex')
writeFileSync(join(releaseDir, `${STABLE}.sha256`), `${hash}  ${STABLE}\n`)
console.log(`Wrote ${dest} from ${candidates[0].name}`)
console.log(`${hash}  ${STABLE}`)
