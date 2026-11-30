#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const NAME = /^[A-Za-z0-9._+-]+$/
const TAG = /^v\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?$/
const URL_LINE = /^((?:[ \t]*-)?[ \t]*url:[ \t]*)['"]?([^'"\s#]+)['"]?[ \t]*$/gm
const PATH_LINE = /^(path:[ \t]*)['"]?([^'"\s#]+)['"]?[ \t]*$/m

export function parseReference(raw, label = 'reference') {
  const parts = String(raw).split('/')
  const name = parts.at(-1)
  const plain = parts.length === 1
  const inVersionFolder = parts.length === 4 && parts[0] === '..' && parts[1] === '..' && TAG.test(parts[2])
  if ((!plain && !inVersionFolder) || name === '.' || name === '..' || !NAME.test(name)) {
    throw new Error(`${label} is not a release file name or ../../<tag>/<name>: ${raw}`)
  }
  return { tag: inVersionFolder ? parts[2] : null, name }
}

function references(source) {
  const found = [...source.matchAll(URL_LINE)].map((match) => ({ raw: match[2], label: 'url' }))
  const pathMatch = PATH_LINE.exec(source)
  if (pathMatch) found.push({ raw: pathMatch[2], label: 'path' })
  return found
}

export function feedReferences(text) {
  const found = references(String(text).replace(/\r\n/g, '\n')).map(({ raw, label }) => parseReference(raw, label))
  if (found.length === 0) throw new Error('updater feed names no files')
  return found
}

export function filesNamedByFeed(text) {
  return [...new Set(feedReferences(text).map(({ name }) => name))]
}

export function pointFeedAtVersion(text, tag) {
  if (!TAG.test(tag)) throw new Error(`not a release tag: ${tag}`)
  const source = String(text).replace(/\r\n/g, '\n')
  filesNamedByFeed(source)
  const point = (prefix, raw, label) => {
    const ref = parseReference(raw, label)
    if (ref.tag && ref.tag !== tag) throw new Error(`${label} ${raw} is not in ${tag}`)
    return `${prefix}../../${tag}/${ref.name}`
  }
  return source
    .replace(URL_LINE, (_line, prefix, raw) => point(prefix, raw, 'url'))
    .replace(PATH_LINE, (_line, prefix, raw) => point(prefix, raw, 'path'))
}

function main() {
  const [file = '', tag] = process.argv.slice(2)
  if (!file) throw new Error('usage: release-feed-files.mjs <updater.yml> [<tag>]')
  const text = readFileSync(file, 'utf8')
  if (tag === undefined) {
    process.stdout.write(`${filesNamedByFeed(text).join('\n')}\n`)
  } else {
    process.stdout.write(pointFeedAtVersion(text, tag))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
