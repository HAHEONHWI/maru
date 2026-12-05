'use strict'

// oxlint-disable-next-line typescript/no-require-imports
const fs = require('node:fs')
// oxlint-disable-next-line typescript/no-require-imports
const { execFileSync } = require('node:child_process')
// oxlint-disable-next-line typescript/no-require-imports
const path = require('node:path')
// oxlint-disable-next-line typescript/no-require-imports
const { pinnedDownload } = require('./server-helper.cjs')
// oxlint-disable-next-line typescript/no-require-imports
const PIN = require('../build/cua-driver.json')

const DIR = 'cua-driver'
const IDENTIFIER = 'com.chaeyn.maru.cua-driver'
const SHIPPED = ['cua-driver', 'LICENSE', 'THIRD_PARTY_NOTICES.md']
const ENTITLEMENTS = path.join(__dirname, '..', 'build', 'entitlements.cua-driver.plist')

function cuaDriverArchive(arch) {
  const file = `cua-driver-rs-${PIN.version}-darwin-${arch}.tar.gz`
  const expected = PIN.sha256[file]
  if (!expected) throw new Error(`cua-driver: build/cua-driver.json pins no sha256 for ${file}`)
  const url = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${PIN.version}/${file}`
  return { file, expected, url }
}

async function pinnedCuaDriver(arch, cacheDir, fetchBytes) {
  const { file, expected, url } = cuaDriverArchive(arch)
  const archive = await pinnedDownload({
    url,
    file,
    expected,
    cacheDir,
    fetchBytes,
    label: 'cua-driver',
  })
  const out = fs.mkdtempSync(path.join(cacheDir, 'extract-'))
  const top = file.replace('.tar.gz', '')
  execFileSync('tar', [
    '-xzf',
    archive,
    '-C',
    out,
    '--strip-components=1',
    ...SHIPPED.map((name) => `${top}/${name}`),
  ])
  return out
}

function placeCuaDriver({ resources, extracted }) {
  const dir = path.join(resources, DIR)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const name of SHIPPED) {
    const from = path.join(extracted, name)
    if (!fs.existsSync(from)) throw new Error(`cua-driver: the release archive has no ${name}`)
    fs.copyFileSync(from, path.join(dir, name))
  }
  fs.chmodSync(path.join(dir, 'cua-driver'), 0o755)
  return dir
}

function cuaDriverOptionsForFile(previous) {
  return (filePath) => {
    const base = previous ? previous(filePath) : undefined
    if (!filePath.endsWith(`/Contents/Resources/${DIR}/cua-driver`)) return base
    return {
      ...base,
      entitlements: ENTITLEMENTS,
      hardenedRuntime: true,
      additionalArguments: ['--identifier', IDENTIFIER],
    }
  }
}

module.exports = {
  PIN,
  IDENTIFIER,
  ENTITLEMENTS,
  cuaDriverArchive,
  pinnedCuaDriver,
  placeCuaDriver,
  cuaDriverOptionsForFile,
}
