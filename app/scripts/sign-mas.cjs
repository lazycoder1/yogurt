// electron-builder's mas.sign (Mac App Store / TestFlight build). The mac build's scripts/sign.cjs gives each helper
// in Resources/bin its own hardened-runtime entitlements; in the store build that would leave them unsandboxed and
// the upload would be rejected. Here every nested program gets build/entitlements.mas.inherit.plist (electron-builder
// already passes that for everything but the app), except yogurt-mcp, which an AI app starts on its own and so needs a
// sandbox of its own (build/entitlements.mas.mcp.plist). The provisioning profile comes from mas.provisioningProfile.
const { basename, join } = require('node:path')
const { retry } = require('./sign.cjs')

/** helpers that are not started by Teardown itself, so cannot inherit its sandbox */
const OWN_SANDBOX = { 'yogurt-mcp': 'entitlements.mas.mcp.plist' }

function masEntitlements(file, buildDir) {
  if (!file.includes('/Contents/Resources/bin/')) return null
  const own = OWN_SANDBOX[basename(file)]
  return own ? join(buildDir, own) : null
}

async function sign(opts) {
  if (!opts.identity) { console.log('  • no signing identity: left unsigned (a store build must be signed)'); return }
  if (opts.platform !== 'mas') throw new Error('scripts/sign-mas.cjs is only for the mas / mas-dev targets')
  if (opts.type !== 'development' && !opts.provisioningProfile) {
    throw new Error('a store build needs mas.provisioningProfile (build/mas/README.md)')
  }
  const { signAsync } = require('@electron/osx-sign')
  const buildDir = join(__dirname, '../build')
  const forFile = opts.optionsForFile
  await retry(() => signAsync({
    ...opts,
    optionsForFile: (file) => {
      const base = forFile ? forFile(file) : {}
      const own = masEntitlements(file, buildDir)
      // the store build has no hardened runtime: App Store apps are protected by the sandbox instead
      return own ? { ...base, entitlements: own, hardenedRuntime: false } : { ...base, hardenedRuntime: false }
    },
  }))
}

module.exports = sign
module.exports.default = sign
module.exports.masEntitlements = masEntitlements
