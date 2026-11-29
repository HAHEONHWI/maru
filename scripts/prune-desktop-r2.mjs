#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PRERELEASE = /^v(\d+)\.(\d+)\.(\d+)-([a-z]+)\.(\d+)$/
const VERSION_FIELD = /^version:[ \t]*['"]?([^'"\s#]+)['"]?[ \t]*$/m
const PRERELEASE_IN_TEXT = /\d+\.\d+\.\d+-[a-z]+\.\d+/g
const FEED_YML = /^desktop\/0\/[^/]+\/[^/]+\.yml$/

export function parseFolder(name) {
  const match = PRERELEASE.exec(name)
  if (!match) return null
  return {
    name,
    channel: match[4],
    order: [match[1], match[2], match[3], match[5]].map(Number),
  }
}

function newerFirst(a, b) {
  for (let i = 0; i < a.order.length; i++) {
    if (a.order[i] !== b.order[i]) return b.order[i] - a.order[i]
  }
  return 0
}

export function referencedFolders(feeds) {
  const referenced = new Set()
  for (const { key, text } of feeds) {
    const version = VERSION_FIELD.exec(String(text))
    if (!version) throw new Error(`${key} has no version field`)
    referenced.add(`v${version[1].replace(/^v/, '')}`)
    for (const match of String(text).matchAll(PRERELEASE_IN_TEXT)) {
      referenced.add(`v${match[0]}`)
    }
  }
  return referenced
}

export function selectPrunable({ folders, referenced, keep = 3, channel }) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`keep must be a whole number of at least 1 (got ${keep})`)
  const groups = new Map()
  for (const name of folders) {
    const folder = parseFolder(name)
    if (!folder) continue
    if (channel && folder.channel !== channel) continue
    const group = groups.get(folder.channel) ?? []
    group.push(folder)
    groups.set(folder.channel, group)
  }
  const prunable = []
  for (const group of groups.values()) {
    for (const folder of group.sort(newerFirst).slice(keep)) {
      if (!referenced.has(folder.name)) prunable.push(folder.name)
    }
  }
  return prunable.sort()
}

export function parseArgs(argv) {
  const options = { apply: false, keep: 3, channel: undefined }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') options.apply = true
    else if (arg === '--keep') options.keep = Number(argv[++i])
    else if (arg === '--channel') {
      options.channel = argv[++i]
      if (!/^[a-z]+$/.test(options.channel ?? '')) throw new Error(`invalid channel: ${options.channel}`)
    } else throw new Error(`unknown argument: ${arg}\nusage: prune-desktop-r2.mjs [--channel <name>] [--keep N] [--apply]`)
  }
  return options
}

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)
  return value
}

function r2() {
  const endpoint = `https://${required('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`
  const bucket = process.env.R2_BUCKET || 'maru-releases'
  const env = {
    ...process.env,
    AWS_ACCESS_KEY_ID: required('R2_ACCESS_KEY_ID'),
    AWS_SECRET_ACCESS_KEY: required('R2_SECRET_ACCESS_KEY'),
    AWS_DEFAULT_REGION: process.env.AWS_DEFAULT_REGION || 'auto',
  }
  const aws = (args) => {
    const result = spawnSync('aws', [...args, '--endpoint-url', endpoint], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 })
    if (result.error) throw new Error(`aws: ${result.error.message}`)
    if (result.status !== 0) throw new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim()}`)
    return result.stdout
  }
  const list = (args) => {
    const out = aws(['s3api', 'list-objects-v2', '--bucket', bucket, ...args, '--output', 'json']).trim()
    return out ? JSON.parse(out) : {}
  }
  return {
    bucket,
    folders: () =>
      (list(['--prefix', 'desktop/', '--delimiter', '/']).CommonPrefixes ?? []).map((p) =>
        p.Prefix.slice('desktop/'.length).replace(/\/$/, ''),
      ),
    feedKeys: () => (list(['--prefix', 'desktop/0/']).Contents ?? []).map((o) => o.Key).filter((key) => FEED_YML.test(key)),
    read: (key) => aws(['s3', 'cp', `s3://${bucket}/${key}`, '-']),
    remove: (name) => aws(['s3', 'rm', `s3://${bucket}/desktop/${name}/`, '--recursive']),
  }
}

export function prune(options, store, log = console.log) {
  const keys = store.feedKeys()
  if (keys.length === 0) throw new Error('no feed yml under desktop/0/; refusing to prune without the feed guard')
  const referenced = referencedFolders(keys.map((key) => ({ key, text: store.read(key) })))
  const folders = store.folders()
  const prunable = selectPrunable({ folders, referenced, keep: options.keep, channel: options.channel })
  log(`feeds reference: ${[...referenced].sort().join(', ')}`)
  if (prunable.length === 0) {
    log('nothing to prune')
    return prunable
  }
  for (const name of prunable) {
    if (!parseFolder(name) || referenced.has(name)) throw new Error(`refusing to delete ${name}`)
    if (options.apply) {
      store.remove(name)
      log(`deleted s3://${store.bucket}/desktop/${name}/`)
    } else {
      log(`would delete s3://${store.bucket}/desktop/${name}/`)
    }
  }
  if (!options.apply) log('dry run; pass --apply to delete')
  return prunable
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    prune(parseArgs(process.argv.slice(2)), r2())
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
