'use strict'

/**
 * electron-builder afterPack hook: the packaged app must be able to open a terminal.
 *
 * node-pty loads lazily with the first terminal, so a package without its native files still
 * starts and only fails when a terminal opens. This hook fails the build instead, and makes every
 * node-pty `spawn-helper` executable: the npm tarball ships the macOS prebuild helpers without
 * the execute bit, and node-pty on macOS spawns every shell through the helper next to the
 * `pty.node` it loaded.
 */
// electron-builder loads hooks as CommonJS.
// oxlint-disable-next-line typescript/no-require-imports
const { chmodSync, existsSync, readFileSync, readdirSync, statSync } = require('node:fs')
// oxlint-disable-next-line typescript/no-require-imports
const path = require('node:path')

/** electron-builder's `Arch` enum. */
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

/** @param {string} dir @param {string} name @returns {string[]} */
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

/** @param {{ appOutDir: string, electronPlatformName: string, arch: number, packager: { appInfo: { productFilename: string } } }} context */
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
}

module.exports = afterPack
module.exports.default = afterPack
module.exports.prepareNodePty = prepareNodePty
module.exports.checkInstaller = checkInstaller
