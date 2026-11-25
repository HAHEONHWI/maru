#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const NAME = /^[A-Za-z0-9._+-]+$/

function add(names, seen, raw, label) {
  if (raw === '.' || raw === '..' || !NAME.test(raw)) {
    throw new Error(`${label} is not a release-directory file name: ${raw}`)
  }
  if (seen.has(raw)) return
  seen.add(raw)
  names.push(raw)
}

/** File names an electron-builder mac updater yml tells clients to download. */
export function filesNamedByFeed(text) {
  const source = String(text).replace(/\r\n/g, '\n')
  const names = []
  const seen = new Set()
  const urlRe = /^(?:[ \t]*-[ \t]*)?url:[ \t]*['"]?([^'"\s#]+)['"]?[ \t]*$/gm
  for (const match of source.matchAll(urlRe)) {
    add(names, seen, match[1], 'url')
  }
  const pathMatch = /^path:[ \t]*['"]?([^'"\s#]+)['"]?[ \t]*$/m.exec(source)
  if (pathMatch) add(names, seen, pathMatch[1], 'path')
  if (names.length === 0) throw new Error('updater feed names no files')
  return names
}

function main() {
  const file = process.argv[2] ?? ''
  if (!file) throw new Error('usage: release-feed-files.mjs <updater.yml>')
  const names = filesNamedByFeed(readFileSync(file, 'utf8'))
  process.stdout.write(`${names.join('\n')}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
