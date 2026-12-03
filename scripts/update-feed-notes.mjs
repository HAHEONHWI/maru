#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { manifestText, stripTag } from './write-update-manifest.mjs'

export function withNotes(manifest, version, body) {
  if (manifest?.latest !== stripTag(version)) return null
  return { ...manifest, notes: manifestText(body) }
}

function main() {
  const [version, file] = process.argv.slice(2)
  if (!version || !file) throw new Error('usage: update-feed-notes.mjs <version> <support.json>')
  const next = withNotes(JSON.parse(readFileSync(file, 'utf8')), version, process.env.RELEASE_BODY ?? '')
  if (next === null) {
    console.log(`skip ${file}`)
    return
  }
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`notes set in ${file}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
