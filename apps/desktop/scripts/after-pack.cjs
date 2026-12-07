'use strict'

// oxlint-disable-next-line typescript/no-require-imports
const { chmodSync, existsSync, readFileSync, readdirSync, statSync } = require('node:fs')
// oxlint-disable-next-line typescript/no-require-imports
const path = require('node:path')
// oxlint-disable-next-line typescript/no-require-imports
const { tmpdir } = require('node:os')
// oxlint-disable-next-line typescript/no-require-imports
const { buildServerHelper, pinnedNode } = require('./server-helper.cjs')
// oxlint-disable-next-line typescript/no-require-imports
const { buildServerBundle } = require('./server-bundle.cjs')
// oxlint-disable-next-line typescript/no-require-imports
const { PIN: CUA_PIN, pinnedCuaDriver, placeCuaDriver } = require('./cua-driver.cjs')

const ARCH_NAMES = ['ia32', 'x64', 'armv7l', 'arm64']

/**
 * Mirrors node-pty's own lookup (lib/utils.js loadNativeModule): build/Release, build/Debug,
 * then prebuilds/<platform>-<arch>.
 *
 * @param {string} ptyDir node_modules/node-pty inside app.asar.unpacked
 * @param {string} platform process.platform of the target
 * @param {string} arch process.arch of the target
 * @returns {{ native: string, helpers: string[] }}
 */
function prepareNodePty(ptyDir, platform, arch) {
  if (!existsSync(ptyDir)) {
    throw new Error(`after-pack: ${ptyDir} is missing; node-pty must be unpacked from app.asar`)
  }
  const dirs = ['build/Release', 'build/Debug', `prebuilds/${platform}-${arch}`]
  const native = dirs
    .map((dir) => path.join(ptyDir, dir))
    .find((dir) => existsSync(path.join(dir, 'pty.node')))
  if (!native) {
    throw new Error(
      `after-pack: no pty.node for ${platform}-${arch} in ${ptyDir} (${dirs.join(', ')})`,
    )
  }
  const helpers = findFiles(ptyDir, 'spawn-helper')
  for (const helper of helpers) chmodSync(helper, statSync(helper).mode | 0o755)
  if (platform === 'darwin' && !existsSync(path.join(native, 'spawn-helper'))) {
    throw new Error(`after-pack: ${native} has pty.node but no spawn-helper`)
  }
  return { native, helpers }
}

function findFiles(dir, name) {
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...findFiles(full, name))
    else if (entry.name === name) found.push(full)
  }
  return found
}

function checkInstaller(resources, source) {
  const shipped = path.join(resources, 'install.sh')
  if (!existsSync(shipped)) {
    throw new Error(`after-pack: ${shipped} is missing; add scripts/install.sh to extraResources`)
  }
  if (!readFileSync(shipped).equals(readFileSync(source))) {
    throw new Error(`after-pack: ${shipped} differs from ${source}`)
  }
  return shipped
}

async function afterPack(context) {
  const platform = context.electronPlatformName
  const arch = ARCH_NAMES[context.arch] ?? String(context.arch)
  const resources =
    platform === 'darwin' || platform === 'mas'
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources',
        )
      : path.join(context.appOutDir, 'resources')
  const ptyDir = path.join(resources, 'app.asar.unpacked', 'node_modules', 'node-pty')
  const { native, helpers } = prepareNodePty(ptyDir, platform === 'mas' ? 'darwin' : platform, arch)
  console.log(
    `  • node-pty  native=${path.relative(resources, native)} spawn-helpers=${helpers.length}`,
  )
  checkInstaller(resources, path.join(__dirname, '..', '..', '..', 'scripts', 'install.sh'))
  console.log('  • installer  install.sh matches scripts/install.sh')
  if (platform === 'darwin') {
    const node = await pinnedNode(arch, path.join(tmpdir(), 'maru-server-helper'))
    const helper = buildServerHelper({ resources, node })
    console.log(
      `  • server helper  ${path.relative(resources, helper)} with node pinned in build/server-helper-node.json`,
    )
    const server = buildServerBundle({
      resources,
      version: context.packager.appInfo.version,
      target: `darwin-${arch}`,
    })
    prepareNodePty(path.join(server, 'app', 'node_modules', 'node-pty'), 'darwin', arch)
    console.log(
      `  • server  ${path.relative(resources, server)} ${readFileSync(path.join(server, 'version'), 'utf8').trim()}`,
    )
    if (arch === 'arm64') {
      const extracted = await pinnedCuaDriver(arch, path.join(tmpdir(), 'maru-cua-driver'))
      const driver = placeCuaDriver({ resources, extracted })
      console.log(
        `  • cua-driver  ${path.relative(resources, driver)} ${CUA_PIN.version} pinned in build/cua-driver.json`,
      )
    } else {
      console.warn(`  • cua-driver  no pinned ${arch} archive; this build ships without cua-driver`)
    }
  }
}

module.exports = afterPack
module.exports.default = afterPack
module.exports.prepareNodePty = prepareNodePty
module.exports.checkInstaller = checkInstaller
