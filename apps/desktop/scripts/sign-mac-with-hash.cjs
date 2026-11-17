'use strict'

/**
 * electron-builder 26 custom mac sign hook.
 *
 * MacTargetHelper.buildSignOptions sets `opts.identity` to the certificate
 * SHA-1 hash, but MacPackager.doSign overwrites it with `identity.name`
 * before calling @electron/osx-sign. codesign then gets
 * `--sign "Developer ID Application: …"`, which is ambiguous when the same
 * common name also exists in the user's login keychain (self-hosted Mac).
 *
 * This hook keeps the hash (preferring CSC_NAME from CI prepare) so codesign
 * receives `--sign <SHA-1>`.
 *
 * @param {import('@electron/osx-sign/dist/cjs/types').SignOptions} configuration
 * @returns {Promise<void>}
 */
module.exports = async function signMacWithHash(configuration) {
  const { sign } = await import('app-builder-lib/out/codeSign/macCodeSign.js')

  const fromEnv = (process.env.CSC_NAME || '').trim()
  const fromOpts = (configuration.identity || '').trim()
  const identity = fromEnv || fromOpts

  if (!identity) {
    throw new Error('sign-mac-with-hash: missing CSC_NAME and configuration.identity')
  }

  // SHA-1 hex (40 chars) is safe to log; never log PKCS#12 material.
  if (/^[0-9A-Fa-f]{40}$/.test(identity)) {
    console.log(`sign-mac-with-hash: codesign identity hash ${identity.toUpperCase()}`)
  } else {
    console.log(
      'sign-mac-with-hash: codesign identity is not a SHA-1 hash; passing through as given',
    )
  }

  await sign({ ...configuration, identity })
}
