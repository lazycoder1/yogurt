import { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, nativeImage, Notification, protocol, screen, type Rectangle } from 'electron'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { CAPTURE_SCHEME, captureIdOf, FREEZE_SHORTCUT, type FrozenFrame, type ScreenCapture } from '../shared/teardown'
import { recordingElapsedMs } from './capture'
import { floatOverFullScreen } from './float'
import { activeMeeting, onMeetingStart, onMeetingStop } from './meeting'
import { isFake } from './paths'
import type { ScreenReady } from './permissions'
import { t } from '../shared/i18n'
import type { Store } from './store'
import { newWindow } from './windows'

/** tests run Yogurt hidden: the overlay is never put on screen there, its page is driven directly */
const BACKGROUND = process.env.YOGURT_BACKGROUND === '1'
/** Yogurt's own floating windows (recording widget, dictation pill, the take-notes card): kept out of the frozen frame */
const FLOATING = ['#widget', '#dictation', '#prompt']
/** the page has this long to draw a frame and say so before the freeze is given up (a crashed or stuck page) */
const READY_MS = 4000

type Grab = { png: Uint8Array; pixelWidth: number; pixelHeight: number; bounds: Rectangle; scale: number }

/** Fake mode: a 960×600 display at 2x, painted with a pattern so the frame is a real image of a known size */
export const FAKE_DISPLAY = { width: 960, height: 600, scale: 2 }
function fakeGrab(): Grab {
  const { width, height, scale } = FAKE_DISPLAY, w = width * scale, h = height * scale
  const px = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, cell = ((x >> 6) + (y >> 6)) & 1
    // BGRA: a soft blue-grey checker with a darker title bar
    px[i] = y < 56 ? 60 : cell ? 235 : 214; px[i + 1] = y < 56 ? 50 : cell ? 228 : 206; px[i + 2] = y < 56 ? 40 : cell ? 222 : 198; px[i + 3] = 255
  }
  const png = nativeImage.createFromBitmap(px, { width: w, height: h }).toPNG()
  return { png, pixelWidth: w, pixelHeight: h, bounds: { x: 0, y: 0, width, height }, scale }
}

/**
 * Teardown: while a recording runs, a shortcut freezes the screen under the pointer in a full-screen overlay
 * (windows/Teardown.tsx). The person draws on it; saving writes one flattened PNG into the meeting's folder and a row
 * that places it in the transcript at the moment the key was pressed. Audio capture is untouched throughout.
 * The overlay window is made when a recording starts, so a freeze only has to capture and show.
 */
/** Why a freeze didn't happen, when the person has something to do about it (Screen Recording) */
export type FreezeNotice = 'settings' | 'blocked' | 'reopen'

export function hookTeardown(d: { store: Store; meetingDir(id: string): string
  /** Screen Recording before each freeze: permissions.ts screenForFreeze (asks on first use, else opens System Settings) */
  screenReady?: () => Promise<ScreenReady> }) {
  let win: BrowserWindow | undefined, registered = false, frame: FrozenFrame | undefined, token = 0, busy = false, shown = false
  let readyTimer: NodeJS.Timeout | undefined, toldTaken = false
  /** tests: the last thing the person was told instead of a freeze */
  let lastNotice: FreezeNotice | null = null
  const notify = (why: FreezeNotice) => {
    lastNotice = why
    console.warn(`TEARDOWN no freeze: ${why}`)
    if (BACKGROUND || isFake() || !Notification.isSupported()) return
    // the permission's own words (permissionCopy.ts) where they fit, so Settings, onboarding and this say the same
    const { title, body } = why === 'reopen'
      ? { title: t('Quit and reopen {product} to use screen freeze'), body: t('The Mac turns on Screen Recording for {product} once it reopens. Then press the freeze shortcut again.') }
      : why === 'blocked'
        ? { title: t('Screen freeze'), body: t('Your organization manages Screen Recording on this Mac, so {product} can’t freeze the screen.') }
        : { title: t('Screen freeze'), body: `${t('In Screen & System Audio Recording, under Screen & System Audio Recording, turn on {listed}.')} ${t('If the Mac asks, quit and reopen {product}. Then press the freeze shortcut again.')}` }
    new Notification({ title, body, silent: true }).show()
  }
  /** floating windows made see-through for the capture, with the opacity to give back */
  let veiled: { w: BrowserWindow; opacity: number }[] = []
  const capturesDir = (meetingId: string) => join(d.meetingDir(meetingId), 'captures')
  const tell = (meetingId: string) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('teardown:changed', meetingId) }

  const overlay = (): BrowserWindow => {
    if (win && !win.isDestroyed()) return win
    const w = win = newWindow({
      width: 800, height: 600, show: false, frame: false, transparent: false, backgroundColor: '#000000', roundedCorners: false, hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, enableLargerThanScreen: true,
      // a Mac panel takes the keyboard without bringing Yogurt's other windows forward or leaving a full-screen call's Space
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      // throttling off: the hidden page keeps painting, so a freeze shows its new frame at once, never the last one
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    floatOverFullScreen(w)
    // above the menu bar, the Dock and a full-screen call
    w.setAlwaysOnTop(true, 'screen-saver')
    const hash = 'teardown'
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
    else void w.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    w.webContents.on('render-process-gone', (_e, details) => {
      console.error(`TEARDOWN overlay page gone reason=${details.reason}`)
      close(); if (!w.isDestroyed()) w.destroy()
    })
    w.on('closed', () => { if (win === w) { win = undefined; close() } })
    return w
  }

  const unveil = () => {
    for (const { w, opacity } of veiled) if (!w.isDestroyed()) w.setOpacity(opacity)
    veiled = []
  }
  /** Yogurt's floating windows go see-through (not hidden: hiding reorders them and the widget remembers its state) */
  const veil = async (): Promise<void> => {
    const ours = BrowserWindow.getAllWindows().filter(w => w !== win && !w.isDestroyed() && w.isVisible() && FLOATING.some(h => w.webContents.getURL().includes(h)))
    if (!ours.length) return
    veiled = ours.map(w => ({ w, opacity: w.getOpacity() }))
    for (const w of ours) w.setOpacity(0)
    // the window server has to composite once without them before the screen is read
    await new Promise(r => setTimeout(r, 60))
  }

  /** ends the freeze: forgets the frame, hides the overlay and tells its page to let the frame go */
  function close() {
    clearTimeout(readyTimer)
    const had = !!frame
    frame = undefined; busy = false; shown = false
    unveil()
    if (win && !win.isDestroyed()) {
      if (win.isVisible()) win.hide()
      if (had) win.webContents.send('teardown:frame')
    }
    // the recording ended while the overlay was up: the overlay waited for the person, and goes now
    if (!activeMeeting() && win && !win.isDestroyed()) win.destroy()
  }

  async function grab(): Promise<Grab | null> {
    if (isFake()) return fakeGrab()
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const { width, height } = display.bounds, scale = display.scaleFactor
    await veil()
    const started = performance.now()
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) } })
    const captured = performance.now()
    const source = sources.find(s => s.display_id === String(display.id)) ?? sources[0]
    if (!source || source.thumbnail.isEmpty()) return null
    const size = source.thumbnail.getSize()
    const png = source.thumbnail.toPNG()
    console.info(`TEARDOWN grab size=${size.width}x${size.height} sourcesMs=${Math.round(captured - started)} pngMs=${Math.round(performance.now() - captured)} bytes=${png.length}`)
    return { png, pixelWidth: size.width, pixelHeight: size.height, bounds: display.bounds, scale: size.width / width }
  }

  async function freeze(): Promise<boolean> {
    const meeting = activeMeeting()
    if (!meeting || busy || frame) return false
    // the moment the key was pressed, before any capture work, on the transcript's clock
    const atMs = recordingElapsedMs(meeting.id) ?? Math.max(0, Date.now() - meeting.startedAt)
    busy = true
    const started = performance.now()
    try {
      // Screen Recording first: the first use shows the Mac's own prompt (no capture this time; it says what to do);
      // turned off before, System Settings opens at it; a managed Mac decides. Granted on the next press: it works.
      const ready = d.screenReady ? await d.screenReady() : 'granted'
      if (ready !== 'granted') {
        if (ready === 'settings' || ready === 'blocked') notify(ready)
        else { lastNotice = null; console.info('TEARDOWN no freeze: the Mac is asking for Screen Recording') }
        busy = false
        return false
      }
      const g = await grab()
      if (!g) {
        // allowed, yet an empty picture: the Mac grants Screen Recording to an app only once it reopens
        console.warn('TEARDOWN the screen could not be captured (no source or an empty image)')
        // (Screen Recording is a Mac permission; elsewhere there is nothing for the person to do about it)
        if (process.platform === 'darwin') notify('reopen')
        busy = false; unveil()
        return false
      }
      lastNotice = null
      // the recording may have stopped while the screen was read: the frame still belongs to that meeting
      frame = { token: ++token, meetingId: meeting.id, atMs, width: g.bounds.width, height: g.bounds.height, scale: g.scale, png: g.png }
      const w = overlay()
      w.setBounds(g.bounds)
      console.info(`TEARDOWN frozen meeting=${meeting.id} atMs=${atMs} size=${g.pixelWidth}x${g.pixelHeight} captureMs=${Math.round(performance.now() - started)}`)
      // the page shows the window itself once the frame is drawn (teardown:ready), so no empty window flashes;
      // a page that never says so (crashed, stuck) must not leave the freeze key dead for the rest of the meeting
      const t = frame.token
      readyTimer = setTimeout(() => { if (frame?.token === t && !shown) { console.error(`TEARDOWN overlay never drew frame=${t}`); close() } }, READY_MS)
      if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => { if (frame?.token === t) w.webContents.send('teardown:frame') })
      else w.webContents.send('teardown:frame')
      return true
    } catch (e) {
      console.error('TEARDOWN freeze failed', e)
      close()
      return false
    }
  }

  const apply = () => {
    const running = !!activeMeeting()
    if (running && !registered) {
      try { registered = globalShortcut.register(FREEZE_SHORTCUT, () => { void freeze() }) } catch { registered = false }
      if (!registered) {
        console.warn(`TEARDOWN ${FREEZE_SHORTCUT} is taken by another app`)
        // once a run: otherwise the key just does nothing, with no way to tell why
        if (!toldTaken && !BACKGROUND && !isFake() && Notification.isSupported()) {
          toldTaken = true
          new Notification({ title: t("The freeze key isn't available"), body: t('Another app is using {keys}, so {product} can’t freeze the screen during this recording.', { keys: process.platform === 'darwin' ? '⌥⇧3' : 'Alt+Shift+3' }), silent: true }).show()
        }
      }
      overlay()
    } else if (!running) {
      if (registered) globalShortcut.unregister(FREEZE_SHORTCUT)
      registered = false
      // a frame on screen stays until the person saves or leaves it: the drawing is theirs, and it saves to that meeting
      if (!frame && win && !win.isDestroyed()) win.destroy()
    }
  }
  const offStart = onMeetingStart(apply), offStop = onMeetingStop(apply)

  const fromOverlay = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!win && !win.isDestroyed() && e.sender === win.webContents
  ipcMain.handle('teardown:frame', (e) => (fromOverlay(e) ? frame ?? null : null))
  // the recording pill's screenshot button: the same freeze as the shortcut (the pill itself is veiled before the capture)
  ipcMain.handle('teardown:freeze', (e): Promise<boolean> | boolean => (fromOverlay(e) ? false : freeze()))
  ipcMain.on('teardown:ready', (e, t: unknown) => {
    if (!fromOverlay(e) || !frame || t !== frame.token || shown) return
    clearTimeout(readyTimer)
    busy = false; shown = true
    if (BACKGROUND) return
    // showInactive and focus, not show: show() activates the app, which can pull Yogurt's main window forward
    // or switch away from a full-screen call's Space; a panel takes the keyboard without that
    win!.showInactive(); win!.focus(); win!.webContents.focus()
  })
  ipcMain.on('teardown:cancel', (e, t: unknown) => { if (fromOverlay(e) && frame && t === frame.token) { console.info(`TEARDOWN discarded atMs=${frame.atMs}`); close() } })
  ipcMain.handle('teardown:save', (e, t: unknown, png: unknown, notes: unknown, width: unknown, height: unknown, steps: unknown): boolean => {
    if (!fromOverlay(e) || !frame || t !== frame.token || !(png instanceof Uint8Array) || !png.length) {
      console.warn(`TEARDOWN save refused overlay=${fromOverlay(e)} frame=${frame?.token ?? 'none'} token=${String(t)} bytes=${png instanceof Uint8Array ? png.length : 'none'}`)
      return false
    }
    const { meetingId, atMs: frozenAtMs } = frame
    // placed at Save, not at the freeze: people talk while they draw, and the image follows what they said about it.
    // Same clock as segments.start_ms; after Stop, where the recording ended.
    const atMs = Math.max(frozenAtMs, recordingElapsedMs(meetingId) ?? frozenAtMs)
    try {
      const dir = capturesDir(meetingId), file = `capture_${String(atMs).padStart(8, '0')}_${Date.now()}.png`
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, file), png)
      try {
        d.store.addCapture({ meetingId, atMs, frozenAtMs, file, createdAt: Date.now(),
          notes: Array.isArray(notes) ? notes.filter((n): n is string => typeof n === 'string').slice(0, 100).map(n => n.slice(0, 2000)) : [],
          steps: Array.isArray(steps) ? steps.slice(0, 200).flatMap((x: unknown) => {
            const o = x as Record<string, unknown> | null
            return o && [o.n, o.x, o.y].every(Number.isFinite) ? [{ n: Number(o.n), x: Number(o.x), y: Number(o.y) }] : []
          }) : [],
          width: Number(width) || 0, height: Number(height) || 0 })
      } catch (err) { rmSync(join(dir, file), { force: true }); throw err }
      console.info(`TEARDOWN saved meeting=${meetingId} atMs=${atMs} frozenAtMs=${frozenAtMs} bytes=${png.length}`)
      close(); tell(meetingId)
      return true
    } catch (err) {
      console.error('TEARDOWN save failed', err)
      return false
    }
  })
  ipcMain.handle('teardown:list', (_e, meetingId: unknown): ScreenCapture[] => (typeof meetingId === 'string' ? d.store.captures(meetingId) : []))
  ipcMain.handle('teardown:remove', (_e, id: unknown) => {
    const c = typeof id === 'number' ? d.store.capture(id) : undefined
    if (!c) return
    d.store.deleteCapture(c.id)
    try { rmSync(join(capturesDir(c.meetingId), basename(c.file)), { force: true }) } catch { /* the row is gone; a leftover file is harmless */ }
    tell(c.meetingId)
  })
  // yogurt-capture://capture/<id>: a saved capture's image, for the transcript (the shipped CSP allows this scheme, not blob:)
  protocol.handle(CAPTURE_SCHEME, (req) => {
    const id = captureIdOf(req.url), c = id === null ? undefined : d.store.capture(id)
    if (!c) return new Response(null, { status: 404 })
    try { return new Response(readFileSync(join(capturesDir(c.meetingId), basename(c.file))), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) }
    catch { return new Response(null, { status: 404 }) }
  })

  // tests: freeze without the global shortcut, and what the overlay is doing
  if (isFake()) Object.assign(((globalThis as Record<string, unknown>).__fake__ ??= {}) as object, {
    teardownFreeze: () => freeze(),
    teardown: () => ({ open: !!frame, shown, busy, registered, notice: lastNotice, frozenAtMs: frame?.atMs ?? null, nowMs: frame ? recordingElapsedMs(frame.meetingId) ?? null : null, meetingId: frame?.meetingId ?? null, overlay: !!win && !win.isDestroyed() }),
  })

  apply()
  return { stop() { offStart(); offStop(); if (registered) globalShortcut.unregister(FREEZE_SHORTCUT); registered = false; clearTimeout(readyTimer); unveil(); if (win && !win.isDestroyed()) win.destroy() } }
}
