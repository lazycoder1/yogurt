import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { appGroup, appId, appleTeam, dataFolder, listedName, mcpServerName, productName, updateFeed } from '../src/shared/project'

// The brand lives in src/shared/project.ts. Files that can't import it (the build's settings, the Mac helpers'
// Info.plist, the native helpers) repeat its values, and these checks keep them in step.
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')

it('the build names the app, its files and its bundle id from the brand', () => {
  const yml = read('electron-builder.yml')
  expect(yml).toMatch(new RegExp(`^appId: ${appId.replace(/\./g, '\\.')}$`, 'm'))
  expect(yml).toMatch(new RegExp(`^productName: ${productName}$`, 'm'))
  expect(yml).toMatch(new RegExp(`^  title: ${productName}$`, 'm'))
  for (const os of ['mac', 'windows', 'linux']) expect(yml).toContain(`artifactName: ${productName}-${os}-\${arch}.\${ext}`)
  expect(yml).toContain(`executableName: ${productName.toLowerCase()}`)
  expect(JSON.parse(read('package.json')).productName).toBe(productName)
  // the system lists the app under the build's name
  expect(listedName).toBe(productName)
})

it('every permission sentence macOS shows names the app by the brand', () => {
  const sentences = read('electron-builder.yml').split('\n').filter((l) => /^\s+NS\w+UsageDescription:/.test(l))
  expect(sentences.length).toBeGreaterThanOrEqual(8)
  for (const s of sentences) {
    expect(s).toContain(productName)
    if ((productName as string) !== 'Yogurt') expect(s).not.toContain('Yogurt')
  }
})

it('the Mac helpers carry the brand name, and the AI apps helper opens the app by its bundle id', () => {
  for (const h of ['yogurt-audio', 'yogurt-mac', 'yogurt-mcp']) {
    expect(read(`native/${h}/Info.plist`)).toContain(`<key>CFBundleName</key><string>${productName}</string>`)
    // the helpers' ids sit under the app's, so one id names the app everywhere (and the store build's signing)
    expect(read(`native/${h}/Info.plist`)).toMatch(new RegExp(`<key>CFBundleIdentifier</key><string>${appId.replace(/\./g, '\\.')}\\.[a-z-]+</string>`))
  }
  const swift = read('native/yogurt-mcp/main.swift')
  expect(swift).toContain(`"-b", "${appId}"`)
  expect(swift).toContain(`/Library/Application Support/${dataFolder}"`)
  const relay = read('native/yogurt-mcp-relay/src/main.rs')
  expect(relay).toContain(`const APP_EXE: &str = "${productName}.exe";`)
  expect(relay).toContain(`.join("${dataFolder}")`)
})

it('a fork never takes upstream’s bundle id or updates itself from upstream’s releases', () => {
  if ((productName as string) === 'Yogurt') return
  expect(appId).not.toBe('so.yogurt.app')
  expect(mcpServerName).not.toBe('yogurt')
  expect(updateFeed === null || updateFeed.owner !== 'FrigadeHQ').toBe(true)
  expect(read('scripts/release-mac.sh')).toContain(`= ${appId} ]`)
})

it('the store build’s app group is the team and bundle id, the same in the app, the AI apps helper and their entitlements', () => {
  expect(appGroup).toBe(`${appleTeam}.${appId}`)
  expect(read('native/yogurt-mcp/main.swift')).toContain(`let appGroup = "${appGroup}"`)
  for (const f of ['build/entitlements.mas.plist', 'build/entitlements.mas.mcp.plist']) expect(read(f)).toContain(`<string>${appGroup}</string>`)
  expect(read('build/mas/electron-builder.mas.yml')).toContain(`ElectronTeamID: ${appleTeam}`)
})
