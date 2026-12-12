import { appGroup, productName } from '../../shared/project'
import { app, ipcMain, nativeImage } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { helperFile, storeBuild } from '../../shared/platform'
import type { Store } from '../store'
import { createMcp, type McpApp } from './server'
import { groupFolder, helperCopyPath, installHelper, LAUNCH_FILE, launchCommand, mcpAddress, publishPipe, writeWhole } from './paths'
import { serveMcp } from './socket'

/** yogurt-mcp, the program an AI app starts: it passes messages between that app and Yogurt */
export function mcpHelperPath(): string {
  const file = helperFile('mcp', process.platform)
  const candidates = [
    process.resourcesPath && join(process.resourcesPath, 'bin', file),
    join(__dirname, '../../resources/bin', file),
  ].filter((x): x is string => !!x)
  return candidates.find((c) => existsSync(c)) ?? candidates.at(-1)!
}

/**
 * Where the helper finds the socket and the quit mark: the profile folder, or in the Mac App Store build the app
 * group's folder, as the sandboxed helper can't see into the app's container (yogurt-mcp/main.swift looks there too).
 */
export function helperFolder(profile: string, store = storeBuild()): string {
  if (!store) return profile
  const dir = groupFolder(userInfo().homedir, appGroup)
  try { mkdirSync(dir, { recursive: true }) } catch (e) { console.error('mcp: could not make the app group folder', e) }
  return dir
}

/** a PNG at most maxEdge pixels on its longer side, as PNG or JPEG, for get_capture_image; null when it can't be read */
export function shrinkImage(png: Uint8Array, maxEdge: number, as: 'png' | 'jpeg'): { data: Uint8Array; width: number; height: number } | null {
  const img = nativeImage.createFromBuffer(Buffer.from(png))
  if (img.isEmpty()) return null
  const { width, height } = img.getSize()
  const k = Math.min(1, maxEdge / Math.max(width, height))
  const out = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' }) : img
  return { data: as === 'jpeg' ? out.toJPEG(85) : out.toPNG(), ...out.getSize() }
}

/** Linux: AI apps are given a copy in the profile folder, because the AppImage's own path moves each launch */
function copyHelper(profile: string): string | undefined {
  const dest = helperCopyPath(process.platform, profile)
  if (!dest) return undefined
  try { installHelper(mcpHelperPath(), dest) } catch (e) { console.error('mcp: could not copy the helper to the profile folder', e) }
  return existsSync(dest) ? dest : undefined
}

/**
 * MCP for AI apps on this Mac, behind Settings (off until turned on). The socket is always there, so an app that
 * connects while it's off is told where to turn it on instead of failing without a word.
 */
export async function hookMcp(d: {
  /** the profile folder: the socket (Mac, Linux) or the pipe's name (Windows) is there, for the helper */
  store: Store; profile: string; enabled: () => boolean; setEnabled: (on: boolean) => void; me: () => string; version: string
  /** "Let AI apps make changes": off unless the person turned it on */
  changesEnabled: () => boolean; setChangesEnabled: (on: boolean) => void
  /** the app's own actions, for the tools that ask or change something */
  app: McpApp
  audio: (id: string) => Promise<Array<{ track: 'me' | 'them'; path: string }>>
  /** Settings is told when apps come and go */
  send: (clients: string[]) => void
}) {
  const mcp = createMcp({ store: d.store, enabled: d.enabled, changesEnabled: d.changesEnabled, me: d.me, version: d.version, audio: d.audio, app: d.app, platform: process.platform,
    // Teardown keeps a meeting's captures in <profile>/meetings/<id>/captures (main/teardown.ts)
    capturesDir: (id) => join(d.profile, 'meetings', id, 'captures'), shrinkImage })
  let server: Awaited<ReturnType<typeof serveMcp>> | undefined
  const address = mcpAddress(process.platform, helperFolder(d.profile), randomBytes(16).toString('hex'))
  try {
    server = await serveMcp(address, mcp, d.send)
    // a second Yogurt handing off to the running one never gets this far (index.ts), and never writes it if it did
    publishPipe(process.platform, d.profile, address, app.hasSingleInstanceLock())
  } catch (e) { console.error('mcp: could not open its socket', e) }
  // what the helper starts when Yogurt is closed (Windows, Linux): recorded each launch, as an AppImage can move
  const launch = launchCommand(process.platform, app.isPackaged, process.execPath, process.env)
  if (launch) { try { writeWhole(join(d.profile, LAUNCH_FILE), launch) } catch (e) { console.error(`mcp: could not record how to open ${productName}`, e) } }
  const copy = copyHelper(d.profile)
  const status = () => ({ enabled: d.enabled(), changes: d.changesEnabled(), clients: server?.clients() ?? [], command: copy ?? mcpHelperPath() })
  ipcMain.handle('mcp:status', status)
  ipcMain.handle('mcp:set', (_e, on: unknown) => { d.setEnabled(on === true); return status() })
  ipcMain.handle('mcp:set-changes', (_e, on: unknown) => { d.setChangesEnabled(on === true); return status() })
  return { close: () => server?.close() }
}
