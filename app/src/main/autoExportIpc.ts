import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { createAutoExporter } from './autoExport'
import { isFake } from './paths'
import { loadSettings, updateSettings } from './settings'
import { t } from '../shared/i18n'
import type { AutoExportState } from '../shared/types'

/**
 * Settings → Backup's "Save a copy of each meeting to a folder". The folder always comes from the system's own folder
 * panel (tests name it with YOGURT_AUTO_EXPORT_PATH); the window only says on, off, change, open or save earlier ones.
 */
export function hookAutoExport(d: { settingsFile: string; indexFile: string; store: Parameters<typeof createAutoExporter>[0]['store']
  window: () => BrowserWindow | undefined; credit: () => boolean; busy: (id: string) => boolean; audio: Parameters<typeof createAutoExporter>[0]['audio']; everyMs?: number
  /**
   * the Mac App Store build: the sandbox only lets Yogurt into a folder picked in the panel, and only until it quits. The
   * panel's security-scoped bookmark is kept (autoExportBookmark) and opened again at each launch.
   */
  sandboxed?: boolean }) {
  const settings = () => loadSettings(d.settingsFile)
  /** the folder's access, while a bookmark holds it open: ends with the next pick */
  let release: (() => void) | undefined
  const reach = (bookmark: string | undefined) => {
    release?.(); release = undefined
    if (!bookmark) return false
    try { const stop = app.startAccessingSecurityScopedResource(bookmark); release = () => { try { stop() } catch { /* already ended */ } }; return true }
    catch (e) { console.warn('auto export: the folder bookmark could not be opened', e); return false }
  }
  if (d.sandboxed && settings().autoExportFolder) reach(settings().autoExportBookmark)
  const send = (channel: string, payload: unknown) => { const w = d.window(); if (w && !w.isDestroyed()) w.webContents.send(channel, payload) }
  const exporter = createAutoExporter({ store: d.store, indexFile: d.indexFile, credit: d.credit, busy: d.busy,
    audio: async (id) => (settings().autoExportAudio ? d.audio(id) : []),
    folder: () => { const s = settings(); return s.autoExport && s.autoExportFolder ? s.autoExportFolder : undefined },
    status: () => send('auto-export:state', state()) })
  const state = (): AutoExportState => {
    const s = settings()
    const on = !!s.autoExport && !!s.autoExportFolder
    return { on, folder: s.autoExportFolder ?? null, failed: on && exporter.status().failed, offerEarlier: on && s.autoExportAsked !== s.autoExportFolder, audio: !!s.autoExportAudio }
  }
  const pick = async (): Promise<string | undefined> => {
    if (isFake()) return process.env.YOGURT_AUTO_EXPORT_PATH
    const opts = { title: t('Choose a folder for your meetings'), buttonLabel: t('Choose'), defaultPath: settings().autoExportFolder,
      properties: ['openDirectory' as const, 'createDirectory' as const], ...(d.sandboxed ? { securityScopedBookmarks: true } : {}) }
    const win = d.window()
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return undefined
    if (d.sandboxed) {
      const bookmark = r.bookmarks?.[0]
      if (!bookmark) { console.warn('auto export: the panel gave no bookmark; the folder is reachable until Yogurt quits') }
      updateSettings(d.settingsFile, { autoExportBookmark: bookmark || undefined })
      reach(bookmark)
    }
    return r.filePaths[0]
  }
  /** the folder whose offer got "Not now" since Yogurt started: turning recordings on doesn't ask again */
  let notNow: string | undefined
  // each time it's turned on or moved, earlier meetings are offered once
  const use = (folder: string) => { notNow = undefined; updateSettings(d.settingsFile, { autoExport: true, autoExportFolder: folder, autoExportAsked: undefined }); exporter.start() }

  ipcMain.handle('auto-export:get', state)
  // turning on without a folder asks for one first; cancelling leaves it off
  ipcMain.handle('auto-export:set', async (_e, on: unknown) => {
    if (on !== true) { updateSettings(d.settingsFile, { autoExport: undefined }); return state() }
    // sandboxed, a folder without its bookmark can't be reached: it is picked again
    const kept = d.sandboxed && !settings().autoExportBookmark ? undefined : settings().autoExportFolder
    const folder = kept ?? await pick()
    if (folder) use(folder)
    return state()
  })
  // earlier meetings are offered again, this time for their recordings, unless that was just turned down
  ipcMain.handle('auto-export:audio', (_e, on: unknown) => {
    const again = notNow === undefined || notNow !== settings().autoExportFolder
    updateSettings(d.settingsFile, on === true ? { autoExportAudio: true, ...(again ? { autoExportAsked: undefined } : {}) } : { autoExportAudio: undefined })
    return state()
  })
  ipcMain.handle('auto-export:choose', async () => {
    const folder = await pick()
    if (folder) use(folder)
    return state()
  })
  ipcMain.handle('auto-export:open', async () => {
    const folder = settings().autoExportFolder
    if (folder && !isFake()) { const err = await shell.openPath(folder); if (err) console.warn('auto export: could not open the folder', err) }
  })
  ipcMain.handle('auto-export:earlier', async (_e, save: unknown) => {
    const folder = settings().autoExportFolder
    if (folder) updateSettings(d.settingsFile, { autoExportAsked: folder })
    if (save !== true) { notNow = folder; return { saved: 0, failed: false } }
    return exporter.saveEarlier((done, total) => send('auto-export:progress', { done, total }))
  })

  const timer = setInterval(() => { exporter.tick().catch((e) => console.error('auto export: tick failed', e)) }, d.everyMs ?? 2000)
  timer.unref?.()
  return { stop: () => { clearInterval(timer); release?.() } }
}
