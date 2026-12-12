import { meterHeights } from './meterGeometry'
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
/** a call starts and the card's Take notes is pressed: the meeting is recording */
async function record(app: ElectronApplication, page: Page) {
  await fake(app, 'signals', { micApps: [zoom], events: [] })
  await (await windowOf(app, '#prompt')).getByTestId('prompt-take-notes').click()
  await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  const widget = await windowOf(app, '#widget')
  await expect(widget.getByTestId('widget')).toBeVisible()
  return widget
}

async function leaveRecorder(w: Page) {
  // The mic swaps its SVG under the pointer. Leave from a target that stays mounted.
  await w.getByTestId('widget-wave').hover()
  await w.mouse.move(0, 0)
}

test('the widget is a narrow vertical recorder with one live wave, a screenshot button and no external shadow', async () => {
  const { app, page } = await launch()
  try {
    expect((await snap(app)).visible).toBe(false)
    const w = await record(app, page)
    const pill = w.getByTestId('widget')
    await expect(pill).toHaveAttribute('data-kind', 'recording')
    await expect(pill).toHaveCSS('width', '42px')
    await expect(pill).toHaveCSS('height', '102px')
    await expect(pill).toHaveAccessibleName(/^Recording /)
    const s = await snap(app)
    expect(s.visible).toBe(true)
    const style = await pill.evaluate((el) => ({ shadow: getComputedStyle(el).boxShadow, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }))
    // The snapshot keeps the resting pill bounds, against the right edge of the screen.
    expect(style).toMatchObject({ width: 42, height: 102 })
    expect(s.bounds).toMatchObject({ width: 42, height: 102 })
    expect(s.bounds!.x + s.bounds!.width).toBe(s.workArea.x + s.workArea.width - 12)
    // logo, level, then the screenshot button, top to bottom
    const shot = w.getByTestId('widget-shot')
    await expect(shot).toBeVisible()
    await expect(shot).toBeEnabled()
    await expect(shot).toHaveAccessibleName(/^Freeze the screen to mark it up \(.+3\)$/)
    const order = await pill.evaluate(el => ['logo', 'widget-wave', 'widget-shot'].map(id => el.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(style.shadow).toBe('none')
    // one meter, moved by the microphone of the fake call
    await expect(w.getByTestId('widget-wave')).toHaveCount(1)
    await expect.poll(async () => Number(await w.getByTestId('widget-wave').getAttribute('data-level')), { timeout: 15_000 }).toBeGreaterThan(0.05)
    await expect(w.getByTestId('widget-time')).toHaveCSS('width', '0px')
    // Recording controls belong in the meeting; the entire pill opens that note.
    await expect(w.getByTestId('widget-pause')).toHaveCount(0)
    await expect(w.getByTestId('widget-stop')).toHaveCount(0)
    await expect(w.getByTestId('widget-resume')).toHaveCount(0)
    await expect(w.getByTestId('logo')).toBeVisible()
    // the Splice mark in the light brand orange, the wave in the pill's white, in both appearances
    for (const colorScheme of ['light', 'dark'] as const) {
      await w.emulateMedia({ colorScheme })
      await expect(w.getByTestId('logo').locator('path')).toHaveCSS('fill', 'rgb(246, 176, 116)')
      await expect(w.getByTestId('widget-wave')).toHaveCSS('color', 'rgb(255, 255, 255)')
    }
    await pill.hover()
    await expect(pill).toHaveAttribute('data-open', 'true')
    await expect(w.getByTestId('widget-time')).toBeVisible()
    await expect(w.getByTestId('widget-time')).not.toHaveText('0:00')
    // open, the screenshot button moves into the header row, left of the mic
    const row = () => pill.evaluate(el => {
      const [button, mic] = ['.widget-shot', '.widget-mic'].map(s => el.querySelector(s)!.getBoundingClientRect())
      return Math.abs(button.top + button.height / 2 - (mic.top + mic.height / 2)) <= 0.5 && button.right < mic.left
    })
    await expect.poll(row).toBe(true)
  } finally { await app.close() }
})

test('the screenshot button freezes the screen without opening the note, the card or a drag', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const pill = w.getByTestId('widget'), before = (await snap(app)).bounds
    await w.getByTestId('widget-shot').hover()
    // resting on the button doesn't open the card over it
    await w.waitForTimeout(500)
    await expect(pill).toHaveAttribute('data-open', 'false')
    await w.getByTestId('widget-shot').click()
    await expect.poll(async () => (await fake<{ open: boolean; meetingId: string | null }>(app, 'teardown')).open).toBe(true)
    const s = await snap(app)
    // still floating (a click on the pill hides it and opens the note), and not moved
    expect(s.visible).toBe(true)
    expect(s.bounds).toEqual(before)
    await expect(pill).toHaveAttribute('data-open', 'false')
  } finally { await app.close() }
})

async function captureCenteredReadout(app: ElectronApplication, pill: Locator, path: string) {
  if (await pill.getAttribute('data-open') !== 'true') return captureCenteredColumn(app, pill, path)
  const png = await pill.screenshot({ path, scale: 'device' })
  const { boxes, controls, center, width } = await pill.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const boxes = ['widget-wave', el.getAttribute('data-open') === 'true' ? 'widget-time' : 'logo'].map(id => {
      const b = el.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
      return { left: b.left - bounds.left, right: b.right - bounds.left, mid: b.top - bounds.top + b.height / 2 }
    })
    const center = el.getAttribute('data-open') === 'true' ? 27 : bounds.height / 2
    const controls = [...el.querySelectorAll('[data-testid="logo"], .widget-mic, .widget-mic svg, .widget-mic-off, .widget-mic-off svg')].map(node => {
      const b = node.getBoundingClientRect()
      return b.top - bounds.top + b.height / 2
    })
    return { boxes, controls, center, width: bounds.width }
  })
  expect(Math.abs(boxes[0].mid - boxes[1].mid)).toBeLessThanOrEqual(0.5)
  for (const box of boxes) expect(Math.abs(box.mid - center)).toBeLessThanOrEqual(0.5)
  for (const mid of controls) expect(Math.abs(mid - center)).toBeLessThanOrEqual(0.5)
  expect(png.readUInt32BE(16)).toBe(Math.round(width) * 2)
  // The old line boxes already lined up. Check the painted mark, digits and strokes at Retina scale too.
  const ink = await app.evaluate(({ nativeImage }, { data, boxes, center }) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
    const pixels = image.toBitmap(), stride = image.getSize().width * 4
    return boxes.map(box => {
      const left = Math.floor(box.left * 2), right = Math.ceil(box.right * 2)
      const firstRow = Math.round((center - 10) * 2), lastRow = Math.round((center + 10) * 2)
      const background = pixels.subarray(firstRow * stride + left * 4, firstRow * stride + left * 4 + 3)
      let top = Infinity, bottom = -Infinity
      for (let y = firstRow; y < lastRow; y++) {
        for (let x = left; x < right; x++) {
          const i = y * stride + x * 4
          if (background.some((channel, c) => pixels[i + c] > channel + 8)) {
            top = Math.min(top, y); bottom = Math.max(bottom, y + 1)
          }
        }
      }
      return (top + bottom) / 4
    })
  }, { data: png.toString('base64'), boxes, center })
  for (const mid of ink) expect(Math.abs(mid - center)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(ink[0] - ink[1])).toBeLessThanOrEqual(0.5)
}

/** At rest the recorder is a column: every item, and its painted ink, sits on the pill's vertical centre line. */
async function captureCenteredColumn(app: ElectronApplication, pill: Locator, path: string) {
  const png = await pill.screenshot({ path, scale: 'device' })
  const { boxes, center, height } = await pill.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const boxes = [...el.querySelectorAll('[data-testid="logo"], [data-testid="widget-wave"], .widget-mic-off, .widget-mic-off svg, .widget-shot, .widget-shot svg')].map(node => {
      const b = node.getBoundingClientRect()
      return { top: b.top - bounds.top, bottom: b.bottom - bounds.top, mid: b.left - bounds.left + b.width / 2 }
    })
    return { boxes, center: bounds.width / 2, height: bounds.height }
  })
  for (const box of boxes) expect(Math.abs(box.mid - center)).toBeLessThanOrEqual(0.5)
  expect(png.readUInt32BE(20)).toBe(Math.round(height) * 2)
  // The painted mark, strokes and icons at Retina scale, not only their boxes.
  const ink = await app.evaluate(({ nativeImage }, { data, boxes, center }) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
    const pixels = image.toBitmap(), stride = image.getSize().width * 4
    return boxes.map(box => {
      const top = Math.floor(box.top * 2), bottom = Math.ceil(box.bottom * 2)
      const firstCol = Math.round((center - 14) * 2), lastCol = Math.round((center + 14) * 2)
      const background = pixels.subarray(top * stride + firstCol * 4, top * stride + firstCol * 4 + 3)
      let left = Infinity, right = -Infinity
      for (let y = top; y < bottom; y++) {
        for (let x = firstCol; x < lastCol; x++) {
          const i = y * stride + x * 4
          if (background.some((channel, c) => pixels[i + c] > channel + 8)) {
            left = Math.min(left, x); right = Math.max(right, x + 1)
          }
        }
      }
      return (left + right) / 4
    })
  }, { data: png.toString('base64'), boxes, center })
  for (const mid of ink) expect(Math.abs(mid - center)).toBeLessThanOrEqual(1)
}

test('the pill follows its column when an item grows', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page), pill = w.getByTestId('widget')
    // The column starts 9px down (8px plus the 1px border) and the screenshot button stays below it as it grows.
    const fit = () => pill.evaluate(el => {
      const column = el.querySelector('.widget-readout')!.getBoundingClientRect(), bounds = el.getBoundingClientRect()
      const shot = el.querySelector('.widget-shot')!.getBoundingClientRect()
      return { width: bounds.width, height: bounds.height, top: column.top - bounds.top, below: shot.top - column.bottom, inset: bounds.bottom - shot.bottom,
        inside: column.height > 0 && column.top >= bounds.top && column.bottom <= bounds.bottom }
    })
    await expect.poll(async () => (await fit()).inside).toBe(true)
    const before = await fit()
    expect(before).toMatchObject({ width: 42, top: 9, below: 8, inset: 9 })
    // A taller badge grows the column by 26px (18px after its 8px gap).
    // React doesn't know this node, so put it back if a render drops it.
    const grow = () => pill.evaluate(el => {
      const column = el.querySelector('.widget-readout')!
      if (column.querySelector('[data-testid="widget-tall"]')) return
      const tall = document.createElement('span')
      tall.dataset.testid = 'widget-tall'
      tall.style.cssText = 'flex:none;width:1px;height:18px'
      column.append(tall)
    })
    await expect.poll(async () => { await grow(); return (await fit()).height }).toBe(before.height + 26)
    const after = await fit()
    await expect(pill.getByTestId('widget-time')).toHaveCSS('width', '0px')
    expect(after).toMatchObject({ inside: true, width: 42, top: 9, below: 8, inset: 9 })
    // The app's own record of the pill follows, so hover and clicks land on what is drawn.
    await expect.poll(async () => (await snap(app)).bounds?.height).toBe(before.height + 26)
    // And back: the pill never stays taller than its column either.
    await pill.evaluate(el => el.querySelector('[data-testid="widget-tall"]')!.remove())
    await expect.poll(async () => (await fit()).height).toBe(before.height)
  } finally { await app.close() }
})

test('the header and expanded card share confirmed mute, across collapse, reload and pause', async ({}, testInfo) => {
  const { app, page } = await launch(undefined, 'slow', '--force-device-scale-factor=2')
  try {
    const w = await record(app, page)
    const pill = w.getByTestId('widget')
    const header = page.getByTestId('note-mic'), card = w.getByTestId('widget-mic')
    const presented = (await fake<{ presented: number }>(app, 'main')).presented
    // Review captures of each mic state in both themes; CI keeps them with the ui-review artifact.
    const capture = async (name: string) => {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme }); await w.emulateMedia({ colorScheme })
        const expanded = name.endsWith('card')
        const details = expanded ? ['logo', 'widget-wave', 'widget-time', 'widget-mic']
          : name === 'off-collapsed' ? ['logo', 'widget-wave', 'widget-mic-off'] : ['logo', 'widget-wave']
        if (expanded) {
          await expect(pill).toHaveCSS('width', '340px')
          await expect(pill.getByTestId('logo').locator('path')).toHaveCSS('fill', 'rgb(246, 176, 116)')
        } else {
          await expect(pill.getByTestId('widget-time')).toHaveCSS('width', '0px')
          await expect(pill).toHaveCSS('width', '42px')
          // the mute badge adds its 24px, its 8px rule above and the 8px gap
          await expect(pill).toHaveCSS('height', name === 'off-collapsed' ? '143px' : '102px')
        }
        await expect(pill.getByTestId('widget-wave')).toHaveCSS('color', 'rgb(255, 255, 255)')
        await expect.poll(() => pill.evaluate((el, ids) => {
          const boxes = ids.map(id => el.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect())
          const open = el.getAttribute('data-open') === 'true'
          // open, a header row left to right; at rest, a column top to bottom
          if (!boxes.every((box, i) => box && (i === 0 || (open ? box.left > boxes[i - 1]!.right : box.top > boxes[i - 1]!.bottom)))) return { check: open ? 'header order' : 'column order', boxes }
          if (open) return null
          const pill = el.getBoundingClientRect(), center = pill.left + pill.width / 2
          const [mark, wave, mic] = boxes
          // Check the painted mark, not the 1px blank inset in its 20px SVG canvas.
          const ink = el.querySelector('[data-testid="logo"] path')!.getBoundingClientRect()
          const compact = { markWidth: mark!.width, markCenter: ink.left + ink.width / 2 - center, waveCenter: wave!.left + wave!.width / 2 - center }
          if (Math.abs(compact.markWidth - 20) > .5 || Math.abs(compact.markCenter) > .5 || Math.abs(compact.waveCenter) > .5) return { check: 'compact column', ...compact }
          if (!mic) return null
          const divider = el.querySelector('.widget-mic-status')?.getBoundingClientRect()
          if (!divider) return { check: 'missing mic divider' }
          const shot = el.querySelector('.widget-shot')!.getBoundingClientRect()
          const fits = divider.top - wave!.bottom === 8 && mic.top - divider.top === 9
            && Math.abs(mic.left + mic.width / 2 - center) <= .5
            && shot.top - divider.bottom === 8 && pill.bottom - shot.bottom === 9
            && mic.width === 24 && mic.height === 24
          return fits ? null : { check: 'mic geometry', divider, mic, wave, shot, pill }
        }, details)).toBeNull()
        await page.getByTestId('note-state').locator('..').screenshot({ path: testInfo.outputPath(`mic-${name}-header-${colorScheme}.png`) })
        await captureCenteredReadout(app, pill, testInfo.outputPath(`mic-${name}-pill-${colorScheme}.png`))
      }
      await page.emulateMedia({ colorScheme: null }); await w.emulateMedia({ colorScheme: null })
    }
    await expect(card).toBeHidden()
    await expect(w.getByTestId('widget-mic-off')).toHaveCount(0)
    await capture('on-collapsed')
    await pill.hover()
    await expect(card).toHaveAccessibleName('Mute my mic')
    await capture('on-card')
    await card.click()
    await expect(header).toHaveAttribute('aria-busy', 'true')
    await expect(card).toBeDisabled()
    await expect(header).toHaveAccessibleName('Unmute my mic')
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect(w.getByTestId('widget-mic-off').locator('..')).toHaveCSS('width', '0px')
    await capture('off-card')
    await leaveRecorder(w)
    await expect(pill).toHaveAttribute('data-open', 'false')
    await expect(w.getByTestId('widget-mic-off')).toBeVisible()
    await capture('off-collapsed')
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    await page.reload()
    await expect(header).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('note-pause').click()
    await expect(header).toBeDisabled()
    await expect(page.getByText('Mic will stay off on resume')).toBeVisible()
    await expect.poll(async () => (await snap(app)).visible).toBe(false)
    await page.screenshot({ path: testInfo.outputPath('mic-paused-note.png') })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.screenshot({ path: testInfo.outputPath(`mic-paused-note-${colorScheme}.png`) })
    }
    await page.getByTestId('note-pause').click()
    // resuming takes a moment, and the mic button ignores keys until it has
    await expect(header).toBeEnabled()
    await header.press('Space')
    await expect(page.getByText('Unmuting mic…')).toBeVisible()
    await expect(header).toHaveAttribute('aria-pressed', 'false')
    await expect(w.getByTestId('widget-mic-off')).toHaveCount(0)
    await pill.hover()
    await expect(card).toHaveAccessibleName('Mute my mic')
    await page.getByTestId('note-stop').click()
  } finally { await app.close() }
})

test('one card click changes the mic icon once in each window, after confirmation', async ({}, testInfo) => {
  const { app, page } = await launch(undefined, 'slow')
  try {
    const w = await record(app, page)
    const pill = w.getByTestId('widget'), card = w.getByTestId('widget-mic')
    await pill.hover()
    await card.click({ trial: true })
    const header = page.getByTestId('note-mic')
    const preview = w.getByTestId('widget-preview-text')
    const top = await preview.evaluate(el => el.getBoundingClientRect().top)
    const watches = await Promise.all([card, header].map(button => button.evaluateHandle(el => {
      const states: string[] = [], icons: string[] = [], statusDelays: number[] = []
      const feedback = el.closest('.widget-pill')?.querySelector('.widget-preview > [role="status"]')
      let pendingAt: number | undefined
      const take = () => {
        const state = el.getAttribute('aria-pressed')!
        const icon = el.querySelector('svg')!.innerHTML
        if (states.at(-1) !== state) states.push(state)
        if (icons.at(-1) !== icon) icons.push(icon)
        if (el.getAttribute('aria-busy') === 'true') pendingAt ??= performance.now()
        else pendingAt = undefined
      }
      take()
      new MutationObserver(take).observe(el, { attributes: true, childList: true, subtree: true })
      if (feedback) new MutationObserver(() => {
        if (pendingAt !== undefined && feedback.classList.contains('mic-pending-status')) statusDelays.push(performance.now() - pendingAt)
      }).observe(feedback, { attributes: true, attributeFilter: ['class'] })
      return { states, icons, statusDelays }
    })))
    for (const [action, previous, next] of [['Muting', 'false', 'true'], ['Unmuting', 'true', 'false']] as const) {
      await card.click()
      await expect(card).toBeDisabled()
      await expect(card).toHaveAttribute('aria-pressed', previous)
      // A second click in either window while the helper is busy cannot issue the opposite command.
      for (const button of [card, header]) await button.evaluate(el => (el as HTMLButtonElement).click())
      const status = w.getByText(`${action} mic…`, { exact: true })
      await expect(status).toBeVisible()
      expect(await preview.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(top, 0)
      await pill.screenshot({ path: testInfo.outputPath(`mic-${action.toLowerCase()}-pending-card.png`) })
      await expect(card).toHaveAttribute('aria-pressed', next)
      await expect(header).toHaveAttribute('aria-pressed', next)
      await expect(status).toBeHidden()
    }
    for (const watch of watches) {
      const { states, icons } = await watch.jsonValue()
      expect(states).toEqual(['false', 'true', 'false'])
      expect(icons).toHaveLength(3)
      expect(icons[0]).toEqual(icons[2])
      expect(icons[1]).not.toEqual(icons[0])
    }
    const { statusDelays } = await watches[0].jsonValue()
    expect(statusDelays).toHaveLength(2)
    for (const delay of statusDelays) expect(delay).toBeGreaterThanOrEqual(650)
  } finally { await app.close() }
})

test('a failed unmute keeps the mic off and the separate call audio warning visible', async () => {
  const { app, page } = await launch(undefined, 'stay-off')
  try {
    const w = await record(app, page)
    await page.getByTestId('note-mic').click()
    await fake(app, 'warn', 'no-system-audio')
    const card = w.getByRole('button', { name: 'Unmute my mic', exact: true })
    await card.click()
    await expect(w.getByText('Mic is still off. Try again.', { exact: true })).toBeVisible()
    await expect(card).toBeEnabled()
    await expect(page.getByTestId('note-mic')).toHaveAttribute('aria-pressed', 'true')
    await expect(w.getByTestId('widget-note')).toHaveText('Mic off. Teardown can’t hear call audio.')
    await expect(w.getByTestId('logo')).toBeVisible()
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

test('Stop closes the floating recorder and prepares a completion notification', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await fake(app, 'warn', 'no-system-audio')
    const preview = await windowOf(app, '#widget')
    await expect(preview.getByTestId('widget-note')).toBeVisible()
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

test('Pause hides the recorder and preview; Resume in the meeting restores its placed position', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const bounds = (await snap(app)).bounds!
    const box = (await w.getByTestId('widget').boundingBox())!
    await w.mouse.move(box.x + 20, box.y + 20)
    const preview = await windowOf(app, '#widget')
    await expect(w.getByTestId('widget')).toHaveAttribute('data-open', 'true')
    await expect(preview.getByTestId('widget-preview')).toBeVisible()
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-paused', 'true')
    await expect(w.getByTestId('widget')).toHaveCount(0)
    await expect(preview.getByTestId('widget')).toHaveCount(0)
    await expect(w.getByTestId('logo')).toHaveCount(0)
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

test('live transcription pausing opens the recorder to say so, then lets it close again (#217)', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await expect(w.getByTestId('widget')).toHaveAttribute('data-open', 'false')
    await fake(app, 'warn', 'live-paused')
    await expect(w.getByTestId('widget')).toHaveAttribute('data-open', 'true')
    await expect(w.getByTestId('widget-note')).toContainText('Live transcription paused')
    // held open it covered other windows for the rest of a long meeting: after 8 s it is the small pill again
    await expect(w.getByTestId('widget')).toHaveAttribute('data-open', 'false', { timeout: 15_000 })
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})

test('a helper that dies is restarted with a hiccup note; a crash loop (a third crash within two minutes) stops the meeting and keeps the notes', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await fake(app, 'crashCapture')
    const preview = await windowOf(app, '#widget')
    await expect(preview.getByTestId('widget-note')).toHaveText('Recording resumed after an interruption.')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    // The warning leaves after 4 s; the hidden conversation stays mounted for the next hover.
    await expect(preview.getByTestId('widget-note')).toHaveCount(0, { timeout: 8000 })
    expect(preview.isClosed()).toBe(false)
    // levels flow again from the new helper
    await expect.poll(async () => Number(await w.getByTestId('widget-wave').getAttribute('data-level')), { timeout: 15_000 }).toBeGreaterThan(0.05)
    // a second crash is restarted too (a long meeting can see a few unrelated ones); a third this soon is a loop
    await fake(app, 'crashCapture')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await fake(app, 'crashCapture')
    await expect.poll(() => w.isClosed()).toBe(true)
    expect((await snap(app)).visible).toBe(false)
    expect((await snap(app)).notice?.title).toBe('Recording stopped. Your notes are safe.')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
  } finally { await app.close() }
})

test('hints retain both unavailable recording inputs', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds!
    await fake(app, 'warn', 'no-system-audio')
    const preview = await windowOf(app, '#widget')
    await expect(preview.getByTestId('widget-note')).toHaveText("Teardown can't hear the call audio. Allow it in System Settings.")
    await fake(app, 'warn', 'no-mic')
    await expect(preview.getByTestId('widget-note')).toContainText("Teardown can't hear your microphone or the call.")
    // Warnings expand the recorder without changing its saved pill bounds.
    expect((await snap(app)).bounds).toEqual(before)
    await w.mouse.move(0, 0)
    await w.waitForTimeout(220)
    await expect(preview.getByTestId('widget-note')).toBeVisible()
    await page.getByTestId('note-pause').click()
    await expect(w.getByTestId('widget')).toHaveCount(0)
    await expect(preview.getByTestId('widget')).toHaveCount(0)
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


test('keyboard Enter and Space open the meeting from the widget', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    for (const key of ['Enter', 'Space']) {
      const before = await fake<{ presented: number }>(app, 'main')
      await w.getByTestId('widget').press(key)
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
    await w.mouse.move(box.x + 20, box.y + 20)
    await w.mouse.down()
    await w.mouse.move(box.x + 22, box.y + 22)
    await w.mouse.up()
    expect((await snap(app)).bounds).toEqual(before)
    await expect.poll(async () => (await fake<{ presented: number }>(app, 'main')).presented).toBe(presented + 1)
  } finally { await app.close() }
})

test('holding the pill does not open the note and a held press can still drag', async () => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    const before = (await snap(app)).bounds!
    const box = (await w.getByTestId('widget').boundingBox())!
    const presented = (await fake<{ presented: number }>(app, 'main')).presented
    await w.mouse.move(box.x + 35, box.y + 20)
    await w.mouse.down()
    await w.waitForTimeout(600)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    await w.mouse.up()
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
    expect((await snap(app)).bounds).toEqual(before)
    await w.mouse.down()
    await w.waitForTimeout(600)
    await w.mouse.move(box.x + 5, box.y + 30)
    await w.mouse.up()
    await expect.poll(async () => (await snap(app)).bounds!.x).toBe(before.x - 30)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presented)
  } finally { await app.close() }
})

test('hover transcript shows a readable conversation and keeps your place when new speech arrives', async ({}, testInfo) => {
  const { app, page } = await launch()
  try {
    const w = await record(app, page)
    await w.getByTestId('widget').hover()
    await expect(w.getByTestId('widget')).toHaveAttribute('data-open', 'true')
    const preview = await windowOf(app, '#widget')
    await expect(w.getByTestId('widget')).toHaveCSS('width', '340px')
    await expect(preview.getByTestId('widget-preview-loading')).toHaveCount(0)
    const id = await page.getByTestId('note').getAttribute('data-meeting-id') || await page.evaluate(() => window.yogurt.widget.state().then(v => v!.meetingId))
    const send = async (start: number, count: number) => app.evaluate(({ BrowserWindow }, { id, start, count }) => {
      const target = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('#widget'))!
      for (let i = start; i < start + count; i++) target.webContents.send('transcript:segment', {
        meetingId: id, track: i % 2 ? 'me' : 'them', startMs: 100000 + i * 3000, endMs: 102000 + i * 3000,
        speaker: i % 2 ? 'me' : 'Alex', text: `Conversation line ${i + 1}. We should keep the next step clear.`,
      })
    }, { id, start, count })
    await send(0, 24)
    const log = preview.getByTestId('widget-preview-text')
    await expect(preview.getByTestId('widget-preview-bubble')).toHaveCount(24)
    await expect(w.getByTestId('widget')).toHaveCSS('height', '390px')
    if (process.env.YOGURT_UI_REVIEW !== 'before') {
      await expect(log).toHaveCSS('overflow-y', 'scroll')
      const scrollbar = () => log.evaluate(el => ({ width: getComputedStyle(el, '::-webkit-scrollbar').width, color: getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor, gutter: el.getBoundingClientRect().width - el.clientWidth }))
      const resting = await scrollbar()
      expect(resting).toMatchObject({ width: '4px', color: 'rgba(255, 255, 255, 0.314)' })
      expect(resting.gutter).toBe(4)
      const spacing = await log.evaluate(el => {
        const card = el.closest('.widget-preview')!
        const bubble = el.querySelector('.widget-preview-bubble')!
        return {
          edge: card.getBoundingClientRect().right - el.getBoundingClientRect().right,
          bubbleGap: el.getBoundingClientRect().right - bubble.getBoundingClientRect().right,
          overflow: el.scrollWidth - el.clientWidth,
        }
      })
      expect(spacing.edge).toBe(4) // the body has a 4px inset
      expect(spacing.bubbleGap).toBeLessThanOrEqual(8) // 4px scrollbar and 4px breathing room
      expect(spacing.overflow).toBe(0)
      await log.hover()
      expect(await scrollbar()).toEqual(resting)
    }
    await expect(log).toContainText('Alex')
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
    await log.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
    await send(24, 1)
    expect(await log.evaluate(el => el.scrollTop)).toBe(0)
    await expect(preview.getByTestId('widget-preview-latest')).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await preview.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await preview.getByTestId('widget-time').hover()
      await preview.screenshot({ path: testInfo.outputPath(`preview-${colorScheme}-before-latest.png`) })
    }
    const mainState = () => app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().includes('#'))!
      return { bounds: main.getBounds(), visible: main.isVisible(), focused: main.isFocused(), minimized: main.isMinimized() }
    })
    const mainBefore = await mainState()
    const presentedBefore = (await fake<{ presented: number }>(app, 'main')).presented
    await preview.getByTestId('widget-preview-latest').click()
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
    expect(await mainState()).toEqual(mainBefore)
    expect((await fake<{ presented: number }>(app, 'main')).presented).toBe(presentedBefore)
    await expect(preview.getByTestId('widget-preview-latest')).toHaveCount(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await preview.emulateMedia({ colorScheme })
      await preview.screenshot({ path: testInfo.outputPath(`preview-${colorScheme}-latest.png`) })
    }
    const before = (await fake<{ presented: number }>(app, 'main')).presented
    if (process.env.YOGURT_UI_REVIEW !== 'before') {
      await expect(preview.getByTestId('widget-preview-open')).toHaveCount(0)
      await expect(preview.locator('.widget-preview-header')).toHaveCount(0)
    }
    await w.getByTestId('widget-wave').click()
    await expect.poll(async () => (await fake<{ presented: number }>(app, 'main')).presented).toBe(before + 1)
  } finally { await app.close() }
})
