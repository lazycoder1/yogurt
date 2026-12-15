import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const zoom = { bundleId: 'us.zoom.xos', name: 'zoom.us' }
type Snap = { visible: boolean; view: { kind: string; note: { text: string } | null; crashed: boolean } | null; notice: { title: string; body: string; meetingId: string } | null; bounds: { x: number; y: number; width: number; height: number } | null; workArea: { x: number; y: number; width: number; height: number } }

async function launch(settings?: object, micAck?: string, ...switches: string[]) {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  if (settings) writeFileSync(join(userData, 'settings.json'), JSON.stringify(settings))
  // These tests control foreground/background explicitly instead of competing for native focus.
  const app = await electron.launch({ args: [...switches, main], env: { ...process.env, YOGURT_BACKGROUND: '1', YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...(micAck && { YOGURT_FAKE_MIC_ACK: micAck }) } })
  // the config's actionTimeout never reaches Electron's windows: without this a click that can't land waits out the
  // whole test, and the stuck app then holds up the worker's teardown too (how "pause says Paused" failed once)
  app.context().setDefaultTimeout(15_000)
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const snap = (app: ElectronApplication) => fake<Snap>(app, 'widget')
const windowOf = async (app: ElectronApplication, hash: string): Promise<Page> => {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(hash))
    if (w) return w
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no ${hash} window`)
}
/** the native window the capsule is drawn in */
const nativeWidget = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().includes('#widget'))?.getBounds() ?? null)
/** a call starts and the card's Take notes is pressed: the meeting is recording */
async function record(app: ElectronApplication, page: Page) {
  await fake(app, 'signals', { micApps: [zoom], events: [] })
  await (await windowOf(app, '#prompt')).getByTestId('prompt-take-notes').click()
  await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  const widget = await windowOf(app, '#widget')
  await expect(widget.getByTestId('widget')).toBeVisible()
  return widget
}


/** The capsule's three controls, top to bottom. */
const CONTROLS = ['widget-open', 'widget-stop', 'widget-shot']
const geometry = (pill: Locator) => pill.evaluate((el, ids) => {
  const bounds = el.getBoundingClientRect(), center = bounds.left + bounds.width / 2
  return { width: bounds.width, height: bounds.height, controls: ids.map(id => {
    const b = el.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
    return { top: b.top - bounds.top, bottom: b.bottom - bounds.top, width: b.width, height: b.height, offCenter: b.left + b.width / 2 - center }
  }) }
}, CONTROLS)

/** Every control, and its painted ink, sits on the capsule's vertical centre line (at Retina scale). */
async function captureCenteredColumn(app: ElectronApplication, pill: Locator, path: string) {
  const png = await pill.screenshot({ path, scale: 'device' })
  const { boxes, center, height } = await pill.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const boxes = [...el.querySelectorAll('.quiet-control > svg')].map(node => {
      const b = node.getBoundingClientRect()
      return { top: b.top - bounds.top, bottom: b.bottom - bounds.top, mid: b.left - bounds.left + b.width / 2 }
    })
    return { boxes, center: bounds.width / 2, height: bounds.height }
  })
  expect(boxes).toHaveLength(3)
  for (const box of boxes) expect(Math.abs(box.mid - center)).toBeLessThanOrEqual(0.5)
  expect(png.readUInt32BE(20)).toBe(Math.round(height) * 2)
  const ink = await app.evaluate(({ nativeImage }, { data, boxes, center }) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
    const pixels = image.toBitmap(), stride = image.getSize().width * 4
    return boxes.map(box => {
      const top = Math.floor(box.top * 2), bottom = Math.ceil(box.bottom * 2)
      const firstCol = Math.round((center - 12) * 2), lastCol = Math.round((center + 12) * 2)
      const background = pixels.subarray(top * stride + firstCol * 4, top * stride + firstCol * 4 + 3)
      let left = Infinity, right = -Infinity
      for (let y = top; y < bottom; y++) {
        for (let x = firstCol; x < lastCol; x++) {
          const i = y * stride + x * 4
          if (background.some((channel, c) => Math.abs(pixels[i + c] - channel) > 8)) { left = Math.min(left, x); right = Math.max(right, x + 1) }
        }
      }
      return (left + right) / 4
    })
  }, { data: png.toString('base64'), boxes, center })
  for (const mid of ink) expect(Math.abs(mid - center)).toBeLessThanOrEqual(1)
}

test('minimised, the recorder is a quiet capsule of three controls at the screen edge, and hovering opens nothing', async ({}, testInfo) => {
  const { app, page } = await launch(undefined, undefined, '--force-device-scale-factor=2')
  try {
    expect((await snap(app)).visible).toBe(false)
    const w = await record(app, page)
    const pill = w.getByTestId('widget')
    await expect(pill).toHaveAttribute('data-kind', 'recording')
    await expect(pill).toHaveAttribute('data-state', 'live')
    await expect(pill).toHaveCSS('width', '36px')
    await expect(pill).toHaveCSS('height', '96px')
    const s = await snap(app)
    expect(s.visible).toBe(true)
    // the app's record of the pill is what is drawn, against the right edge of the screen
    expect(s.bounds).toMatchObject({ width: 36, height: 96 })
    expect(s.bounds!.x + s.bounds!.width).toBe(s.workArea.x + s.workArea.width - 12)
    // its window is the capsule and a 6pt margin for the shadow, nothing more: no transparent area over other apps
    expect(await nativeWidget(app)).toEqual({ x: s.bounds!.x - 6, y: s.bounds!.y - 6, width: 48, height: 108 })
    expect(await pill.boundingBox()).toEqual({ x: 6, y: 6, width: 36, height: 96 })
    // the voice level, Stop, then the screen freeze, top to bottom: 28pt each, 2pt apart, inside a 4pt inset
    const g = await geometry(pill)
    expect(g.controls.map(c => [c.top, c.width, c.height])).toEqual([[4, 28, 28], [34, 28, 28], [64, 28, 28]])
    for (const c of g.controls) expect(Math.abs(c.offCenter)).toBeLessThanOrEqual(0.5)
    await expect(w.getByTestId('widget-open')).toHaveAccessibleName(/^Recording .+\. Open .+$/)
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', /^Open /)
    await expect(w.getByTestId('widget-stop')).toHaveAccessibleName('Stop recording')
    await expect(w.getByTestId('widget-stop')).toHaveAttribute('title', 'Stop recording')
    await expect(w.getByTestId('widget-shot')).toHaveAccessibleName(/^Freeze the screen to mark it up \(.+3\)$/)
    await expect(w.getByTestId('widget-shot')).toBeEnabled()
    // nothing to read: no transcript, title, clock or logo
    for (const gone of ['widget-preview', 'widget-time', 'logo', 'widget-mic']) await expect(w.getByTestId(gone)).toHaveCount(0)
    await expect(pill).not.toContainText(/\S/)
    // one level, moved by the microphone of the fake call
    await expect(w.getByTestId('widget-wave')).toHaveCount(1)
    await expect.poll(async () => Number(await w.getByTestId('widget-wave').getAttribute('data-level')), { timeout: 15_000 }).toBeGreaterThan(0.05)
    // its lines run across the capsule, stacked top to bottom, and the voice changes their width, never their height
    const painted = () => w.getByTestId('widget-wave').evaluate(svg => [...svg.querySelectorAll('line')].map(l => { const b = l.getBoundingClientRect(); return { top: b.top, width: b.width, height: b.height } }))
    const frames: { top: number; width: number; height: number }[][] = []
    for (let i = 0; i < 12; i++) { frames.push(await painted()); await w.waitForTimeout(80) }
    for (const frame of frames) {
      expect(frame).toHaveLength(5)
      for (const [i, bar] of frame.entries()) {
        expect(bar.height).toBeLessThanOrEqual(2.5)
        if (i) expect(bar.top).toBeGreaterThan(frame[i - 1].top)
      }
    }
    expect(new Set(frames.map(f => f.map(b => b.width.toFixed(1)).join())).size).toBeGreaterThan(1)
    for (const i of [0, 1, 2, 3, 4]) expect(new Set(frames.map(f => f[i].top.toFixed(2))).size).toBe(1)
    // the Sundial surface and inks, in both appearances
    const looks = { light: { bg: 'rgb(255, 255, 255)', ink: 'rgb(102, 96, 88)', level: 'rgb(148, 72, 15)' }, dark: { bg: 'rgb(49, 46, 40)', ink: 'rgb(198, 186, 170)', level: 'rgb(251, 181, 121)' } }
    for (const colorScheme of ['light', 'dark'] as const) {
      await w.emulateMedia({ colorScheme })
      await expect(pill).toHaveCSS('background-color', looks[colorScheme].bg)
      await expect(w.getByTestId('widget-stop')).toHaveCSS('color', looks[colorScheme].ink)
      await expect(w.getByTestId('widget-open')).toHaveCSS('color', looks[colorScheme].level)
      await w.evaluate(scheme => { document.body.style.background = scheme === 'light' ? '#E9E4DA' : '#2A2B30' }, colorScheme)
      await captureCenteredColumn(app, pill, testInfo.outputPath(`capsule-${colorScheme}.png`))
    }
    // a hover changes nothing but a button's tint: no card, no transcript, no growth
    await pill.hover({ position: { x: 18, y: 18 } })
    await w.waitForTimeout(600)
    await expect(pill).toHaveCSS('height', '96px')
    await expect(pill).toHaveCSS('width', '36px')
    await expect(w.getByTestId('widget-preview')).toHaveCount(0)
    expect((await snap(app)).bounds).toEqual(s.bounds)
  } finally { await app.close() }
})

test('the screenshot button freezes the screen without opening the note or dragging', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds, presented = (await fake<{ presented: number }>(app, 'main')).presented
    await w.getByTestId('widget-shot').click()
    await expect.poll(async () => (await fake<{ open: boolean; meetingId: string | null }>(app, 'teardown')).open).toBe(true)
    const s = await snap(app)
    // still floating (a click on the level hides it and opens the note), and not moved
    expect(s.visible).toBe(true)
    expect(s.bounds).toEqual(before)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
  } finally { await app.close() }
})

test('Stop in the capsule ends the recording where you are, without bringing the note forward', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const presented = (await fake<{ presented: number }>(app, 'main')).presented
    await w.getByTestId('widget-stop').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
    await expect.poll(() => w.isClosed()).toBe(true)
    expect((await snap(app)).visible).toBe(false)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    // ended here: the completion is recorded, but no banner repeats it
    await expect.poll(async () => (await snap(app)).notice?.title).toBe('Meeting captured')
  } finally { await app.close() }
})

test('a muted mic shows in the level\'s place, across reload and pause, without changing the capsule', async ({}, testInfo) => {
  const { app, page } = await launch(undefined, 'slow')
  try {
    const w = await record(app, page)
    const pill = w.getByTestId('widget'), header = page.getByTestId('note-mic')
    const bounds = (await snap(app)).bounds
    await expect(w.getByTestId('widget-mic-off')).toHaveCount(0)
    await header.click()
    await expect(header).toHaveAttribute('aria-pressed', 'true')
    await expect(pill).toHaveAttribute('data-state', 'muted')
    await expect(w.getByTestId('widget-mic-off')).toBeVisible()
    await expect(w.getByTestId('widget-wave')).toHaveCount(0)
    await expect(w.getByTestId('widget-open')).toHaveAccessibleName(/Mic off in Teardown/)
    for (const colorScheme of ['light', 'dark'] as const) {
      await w.emulateMedia({ colorScheme })
      await expect(w.getByTestId('widget-open')).toHaveCSS('color', colorScheme === 'light' ? 'rgb(171, 49, 66)' : 'rgb(255, 154, 164)')
      await pill.screenshot({ path: testInfo.outputPath(`capsule-muted-${colorScheme}.png`) })
    }
    expect((await snap(app)).bounds).toEqual(bounds)
    await page.reload()
    await expect(header).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('note-pause').click()
    await expect.poll(async () => (await snap(app)).visible).toBe(false)
    await page.getByTestId('note-pause').click()
    await expect(header).toBeEnabled()
    await header.press('Space')
    await expect(header).toHaveAttribute('aria-pressed', 'false')
    await expect(w.getByTestId('widget-mic-off')).toHaveCount(0)
    await expect(w.getByTestId('widget-wave')).toBeVisible()
    await expect(pill).toHaveAttribute('data-state', 'live')
    await page.getByTestId('note-stop').click()
  } finally { await app.close() }
})

test('a failed unmute and a missing call audio show as a warning in the capsule', async () => {
  const { app, page } = await launch(undefined, 'stay-off')
  try {
    const w = await record(app, page)
    await page.getByTestId('note-mic').click()
    await fake(app, 'warn', 'no-system-audio')
    await page.getByRole('button', { name: 'Unmute my mic', exact: true }).click()
    await expect(page.getByTestId('note-mic')).toHaveAttribute('aria-pressed', 'true')
    await expect(w.getByTestId('widget')).toHaveAttribute('data-state', 'warning')
    await expect(w.getByTestId('widget-warning')).toBeVisible()
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', 'Mic off. Teardown can’t hear call audio.')
    await expect(w.getByRole('status')).toHaveText('Mic off. Teardown can’t hear call audio.')
  } finally { await app.close() }
})

test('a lost mute reply closes the recording and explains the failure in the note', async () => {
  const { app, page } = await launch(undefined, 'missing')
  try {
    await record(app, page)
    await page.getByRole('button', { name: 'Mute my mic', exact: true }).click()
    await expect(page.getByTestId('note-mic')).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByTestId('note-mic')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/, { timeout: 15000 })
    await expect(page.getByText('Mic mute couldn’t be confirmed.', { exact: true })).toBeVisible()
  } finally { await app.close() }
})

test('Stop in the meeting closes the floating recorder and prepares a completion notification', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await fake(app, 'warn', 'no-system-audio')
    await expect(w.getByTestId('widget-warning')).toBeVisible()
    const before = await fake<{ presented: number }>(app, 'main')
    await page.getByTestId('note-stop').click()
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(before.presented)
    await expect.poll(() => w.isClosed()).toBe(true)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).bounds).toBeNull()
    expect((await snap(app)).notice?.title).toBe('Meeting captured')
  } finally { await app.close() }
})

test('Pause hides the recorder; Resume in the meeting restores its placed position', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const bounds = (await snap(app)).bounds!
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'true')
    await expect(w.getByTestId('widget')).toHaveCount(0)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).notice).toBeNull()
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'false')
    await expect(w.getByTestId('widget-wave')).toBeVisible()
    expect((await snap(app)).visible).toBe(true)
    expect((await snap(app)).bounds).toEqual(bounds)
    await page.getByTestId('note-pause').click()
    await expect(w.getByTestId('widget')).toHaveCount(0)
    await page.getByTestId('note-stop').click()
    await expect.poll(() => w.isClosed()).toBe(true)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
  } finally { await app.close() }
})

test('a failed Resume stays paused and hidden until a successful retry in the meeting', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await page.getByTestId('note-pause').click()
    await app.evaluate(({ ipcMain }) => {
      type Invoke = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
      const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Invoke> })._invokeHandlers.get('meetings:set-paused')!
      ipcMain.removeHandler('meetings:set-paused')
      let fails = true
      ipcMain.handle('meetings:set-paused', (event, ...args) => {
        if (fails) { fails = false; return false }
        return original(event, ...args)
      })
    })
    const bounds = (await snap(app)).bounds!
    await page.getByTestId('note-pause').click()
    await expect(page.getByText("Couldn't resume the recording. Try again.", { exact: true })).toBeVisible()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'true')
    await expect(w.getByTestId('widget')).toHaveCount(0)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).bounds).toEqual(bounds)
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'false')
    await expect(w.getByTestId('widget-wave')).toBeVisible()
    expect((await snap(app)).visible).toBe(true)
    await page.getByTestId('note-stop').click()
  } finally { await app.close() }
})

test('clicking the widget opens the note', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const meeting = (await fake<{ route: string }>(app, 'main')).route
    await fake(app, 'go', '')
    await expect(page.getByTestId('home')).toBeVisible()
    const before = await fake<{ presented: number }>(app, 'main')
    await w.getByTestId('widget-wave').click()
    await expect(page.getByTestId('note-title')).toBeVisible()
    // the main window is brought to the front on the note (hidden in test runs, so the request is what is checked)
    expect(await fake<{ presented: number; route: string }>(app, 'main')).toMatchObject({ presented: before.presented + 1, route: meeting })
    expect((await snap(app)).visible).toBe(false)
  } finally { await app.close() }
})

test('closing the foreground window reveals the recorder and its click reopens that meeting', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const meeting = (await fake<{ route: string }>(app, 'main')).route
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#'))!
      main.isFocused = () => true
      main.isVisible = () => true
      main.emit('focus')
    })
    expect((await snap(app)).visible).toBe(false)
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#'))!
      // This fixture owns visibility; close now hides the same window instead of destroying it.
      main.isVisible = () => false
      main.close(); main.emit('hide')
    })
    await expect.poll(async () => (await snap(app)).visible).toBe(true)
    await w.getByTestId('widget-wave').click()
    await expect.poll(async () => (await fake<{ route: string }>(app, 'main')).route).toBe(meeting)
    expect((await snap(app)).visible).toBe(false)
    await expect.poll(() => app.windows().some((p) => !p.url().includes('#') && !p.isClosed())).toBe(true)
    expect(page.isClosed()).toBe(false)
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})

test('the recorder hides when the main window is foregrounded and returns when it is backgrounded', async () => {
  const { app, page } = await launch()
  try {
    await record(app, page)
    expect((await snap(app)).visible).toBe(true)
    // Hidden test windows never receive macOS focus. Exercise the same native focus/blur events directly.
    const foreground = (value: boolean) => app.evaluate(({ BrowserWindow }, value) => {
      const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#'))!
      main.isFocused = () => value
      main.isVisible = () => true
      main.emit(value ? 'focus' : 'blur')
    }, value)
    await foreground(true)
    expect((await snap(app)).visible).toBe(false)
    // Renames/hints and first sizing must not re-show it over the foreground app.
    await fake(app, 'warn', 'no-system-audio')
    expect((await snap(app)).visible).toBe(false)
    await foreground(false)
    expect((await snap(app)).visible).toBe(true)
    await page.getByTestId('note-stop').click()
    await foreground(true)
    expect((await snap(app)).visible).toBe(false)
  } finally { await app.close() }
})

test('a live transcription pause has its say in the capsule, then the capsule is quiet again (#217)', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const bounds = (await snap(app)).bounds
    await fake(app, 'warn', 'live-paused')
    await expect(w.getByTestId('widget')).toHaveAttribute('data-state', 'warning')
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', /^Live transcription paused/)
    expect((await snap(app)).bounds).toEqual(bounds)
    // after 8 s the hint has passed and the level is back
    await expect(w.getByTestId('widget')).toHaveAttribute('data-state', 'live', { timeout: 15_000 })
    await expect(w.getByTestId('widget-wave')).toBeVisible()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})

test('a helper that dies is restarted with a hiccup note; a crash loop (a third crash within two minutes) stops the meeting and keeps the notes', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await fake(app, 'crashCapture')
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', 'Recording resumed after an interruption.')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    // the warning leaves after 4 s
    await expect(w.getByTestId('widget-warning')).toHaveCount(0, { timeout: 8000 })
    // levels flow again from the new helper
    await expect.poll(async () => Number(await w.getByTestId('widget-wave').getAttribute('data-level')), { timeout: 15_000 }).toBeGreaterThan(0.05)
    await fake(app, 'crashCapture')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await fake(app, 'crashCapture')
    await expect.poll(() => w.isClosed()).toBe(true)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).notice?.title).toBe('Recording stopped. Your notes are safe.')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
  } finally { await app.close() }
})

test('hints retain both unavailable recording inputs, in the capsule and the meeting', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds!
    await fake(app, 'warn', 'no-system-audio')
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', "Teardown can't hear the call audio. Allow it in System Settings.")
    await fake(app, 'warn', 'no-mic')
    await expect(w.getByTestId('widget-open')).toHaveAttribute('title', /Teardown can't hear your microphone or the call\./)
    // warnings never grow or move the capsule
    expect((await snap(app)).bounds).toEqual(before)
    await page.getByTestId('note-pause').click()
    await expect(w.getByTestId('widget')).toHaveCount(0)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).bounds).toEqual(before)
    await expect(page.getByTestId('rec-hint')).toContainText("Teardown can't hear your microphone or the call.")
  } finally { await app.close() }
})

test('the card and the widget speak the interface language, like the main window', async () => {
  // Hebrew reads right to left, so the page's direction shows the language took even before its table exists
  const { app, page } = await launch({ language: 'he' })
  try {
    await expect(page.locator('html')).toHaveAttribute('lang', 'he')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await fake(app, 'signals', { micApps: [zoom], events: [] })
    const card = await windowOf(app, '#prompt')
    await expect(card.locator('html')).toHaveAttribute('lang', 'he')
    await expect(card.locator('html')).toHaveAttribute('dir', 'rtl')
    await card.getByTestId('prompt-take-notes').click()
    const w = await windowOf(app, '#widget')
    await expect(w.locator('html')).toHaveAttribute('lang', 'he')
    await expect(w.locator('html')).toHaveAttribute('dir', 'rtl')
  } finally { await app.close() }
})


test('keyboard Enter and Space on the level open the meeting', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    for (const key of ['Enter', 'Space']) {
      const before = await fake<{ presented: number }>(app, 'main')
      await w.getByTestId('widget-open').press(key)
      await expect.poll(async () => (await fake<{ presented: number }>(app, 'main')).presented).toBe(before.presented + 1)
    }
  } finally { await app.close() }
})

test('pointer movement below the drag threshold still opens the note without moving the recorder', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds!
    const box = (await w.getByTestId('widget').boundingBox())!
    const presented = (await fake<{ presented: number }>(app, 'main')).presented
    await w.mouse.move(box.x + 18, box.y + 16)
    await w.mouse.down()
    await w.mouse.move(box.x + 20, box.y + 18)
    await w.mouse.up()
    expect((await snap(app)).bounds).toEqual(before)
    await expect.poll(async () => (await fake<{ presented: number }>(app, 'main')).presented).toBe(presented + 1)
  } finally { await app.close() }
})

test('holding the capsule does not open the note and a held press can still drag', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds!
    const box = (await w.getByTestId('widget').boundingBox())!
    const presented = (await fake<{ presented: number }>(app, 'main')).presented
    await w.mouse.move(box.x + 18, box.y + 16)
    await w.mouse.down()
    await w.waitForTimeout(600)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    await w.mouse.up()
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    expect((await snap(app)).bounds).toEqual(before)
    await w.mouse.down()
    await w.waitForTimeout(600)
    await w.mouse.move(box.x - 12, box.y + 26)
    await w.mouse.up()
    await expect.poll(async () => (await snap(app)).bounds!.x).toBe(before.x - 30)
    expect((await snap(app)).bounds!.width).toBe(36)
    // the window moved with it, still only the capsule and its shadow
    expect(await nativeWidget(app)).toEqual({ x: before.x - 36, y: before.y + 10 - 6, width: 48, height: 108 })
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
  } finally { await app.close() }
})
