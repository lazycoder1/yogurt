import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// the Mac App Store build: the sandbox forgets a picked folder on quit, so its security-scoped bookmark is kept and opened
const handlers = new Map<string, (...a: unknown[]) => unknown>()
const picked: { path?: string; bookmark?: string; opts?: Record<string, unknown> } = {}
const opened: string[] = [], released: string[] = []
vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, f: (...a: unknown[]) => unknown) => { handlers.set(c, f) } },
  dialog: { showOpenDialog: async (opts: Record<string, unknown>) => { picked.opts = opts; return picked.path ? { canceled: false, filePaths: [picked.path], bookmarks: picked.bookmark ? [picked.bookmark] : [] } : { canceled: true, filePaths: [] } } },
  shell: { openPath: async () => '' },
  app: { startAccessingSecurityScopedResource: (b: string) => { opened.push(b); return () => { released.push(b) } } },
}))

import { hookAutoExport } from '../src/main/autoExportIpc'
import { openStore } from '../src/main/store'
import { loadSettings, updateSettings } from '../src/main/settings'

let root: string
const hooks: ReturnType<typeof hookAutoExport>[] = []
const call = <T>(c: string, ...a: unknown[]) => handlers.get(c)!({}, ...a) as Promise<T>
const start = () => {
  const h = hookAutoExport({ settingsFile: join(root, 'settings.json'), indexFile: join(root, 'auto-export.json'), store: openStore(':memory:'), window: () => undefined,
    credit: () => false, busy: () => false, everyMs: 60_000, audio: async () => [], sandboxed: true })
  hooks.push(h); return h
}
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'yogurt-auto-export-bookmark-')); handlers.clear(); opened.length = 0; released.length = 0; for (const k of Object.keys(picked)) delete picked[k as keyof typeof picked] })
afterEach(() => { for (const h of hooks.splice(0)) h.stop(); rmSync(root, { recursive: true, force: true }) })

it('asks the panel for a bookmark, keeps it, and opens it again at the next launch', async () => {
  picked.path = join(root, 'Vault'); picked.bookmark = 'BOOKMARK-1'; mkdirSync(picked.path)
  start()
  expect((await call<{ on: boolean }>('auto-export:set', true)).on).toBe(true)
  expect(picked.opts).toMatchObject({ securityScopedBookmarks: true })
  expect(loadSettings(join(root, 'settings.json')).autoExportBookmark).toBe('BOOKMARK-1')
  expect(opened).toEqual(['BOOKMARK-1'])
  hooks.splice(0).forEach(h => h.stop())
  expect(released).toEqual(['BOOKMARK-1'])
  start()
  expect(opened).toEqual(['BOOKMARK-1', 'BOOKMARK-1'])
})

it('a kept folder without its bookmark is picked again when turned on', async () => {
  updateSettings(join(root, 'settings.json'), { autoExportFolder: join(root, 'Old') })
  picked.path = join(root, 'New'); picked.bookmark = 'BOOKMARK-2'; mkdirSync(picked.path)
  start()
  const s = await call<{ on: boolean; folder: string }>('auto-export:set', true)
  expect(s.folder).toBe(join(root, 'New'))
  expect(opened).toEqual(['BOOKMARK-2'])
})
