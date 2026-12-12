import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
// fake mode's display: 960×600 points at 2x (main/teardown.ts FAKE_DISPLAY)
const FRAME = { width: 1920, height: 1200 }
type State = { notice: string | null; open: boolean; shown: boolean; busy: boolean; registered: boolean; frozenAtMs: number | null; nowMs: number | null; meetingId: string | null; overlay: boolean }

const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const windowOf = async (app: ElectronApplication, hash: string): Promise<Page> => {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(hash))
    if (w) return w
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no ${hash} window`)
}
/** a save encodes a PNG first; on a busy machine, in a window never on screen, that can take seconds */
const saved = { timeout: 20_000 }
const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
/** width and height from a PNG's header */
const pngSize = (file: string) => { const b = readFileSync(file); return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } }

/** The freeze key, as the shortcut would press it; the overlay is up with the frame drawn */
async function freeze(app: ElectronApplication): Promise<{ overlay: Page; frozenAtMs: number }> {
  expect(await fake<boolean>(app, 'teardownFreeze')).toBe(true)
  await expect.poll(() => fake<State>(app, 'teardown').then(s => s.shown)).toBe(true)
  const overlay = await windowOf(app, '#teardown')
  await expect(overlay.getByTestId('teardown-frame')).toHaveAttribute('data-width', String(FRAME.width))
  return { overlay, frozenAtMs: (await fake<State>(app, 'teardown')).frozenAtMs! }
}
async function scribble(overlay: Page) {
  await overlay.mouse.move(200, 200)
  await overlay.mouse.down()
  for (let i = 1; i <= 10; i++) await overlay.mouse.move(200 + i * 20, 200 + i * 8)
  await overlay.mouse.up()
}

test('Teardown: freeze during a recording, draw or type, Return puts it in the transcript where it was saved; Esc leaves nothing', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-teardown-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  app.context().setDefaultTimeout(15_000)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    // no recording: the freeze key does nothing
    expect(await fake<boolean>(app, 'teardownFreeze')).toBe(false)

    await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await page.getByTestId('note-transcript-toggle').click()
    await expect.poll(() => fake<State>(app, 'teardown').then(s => s.registered)).toBe(true)
    const captures = page.getByTestId('transcript-capture')
    const files = () => { try { return readdirSync(join(userData, 'meetings', id, 'captures')).filter(f => f.endsWith('.png')) } catch { return [] } }

    // 0. Screen Recording off: the first press shows the Mac's ask, a later one opens System Settings; once it is on,
    // the very next press freezes
    await fake(app, 'permission', ['screen', 'denied'])
    expect(await fake<boolean>(app, 'teardownFreeze')).toBe(false)
    expect((await fake<State>(app, 'teardown')).notice).toBeNull()
    expect(await fake<boolean>(app, 'teardownFreeze')).toBe(false)
    expect((await fake<State>(app, 'teardown')).notice).toBe('settings')
    expect((await fake<{ systemSettings: string[] }>(app, 'main')).systemSettings.at(-1)).toContain('Privacy_ScreenCapture')
    await fake(app, 'permission', ['screen', 'granted'])

    // 1. right away, before anything has been said: draw for a second, Return. It sits where it was saved, not frozen.
    const before = (await page.evaluate(() => window.yogurt.widget.state()))!.elapsedMs
    const first = await freeze(app)
    expect(first.frozenAtMs).toBeGreaterThanOrEqual(Math.max(0, before - 1500))
    expect(first.frozenAtMs).toBeLessThan(before + 1500)
    await scribble(first.overlay)
    await expect(first.overlay.getByRole('button', { name: 'Undo' })).toBeEnabled()
    await first.overlay.waitForTimeout(1000)
    const firstSaveFrom = (await fake<State>(app, 'teardown')).nowMs!
    await first.overlay.keyboard.press('Enter')
    await expect.poll(() => fake<State>(app, 'teardown').then(s => s.open), saved).toBe(false)
    await expect(captures).toHaveCount(1, saved)
    const firstAt = Number(await captures.first().getAttribute('data-at'))
    expect(firstAt).toBeGreaterThanOrEqual(firstSaveFrom)
    // a save takes a moment: the first PNG encode in a window that is never on screen (tests) takes about a second
    expect(firstAt).toBeLessThan(firstSaveFrom + 15_000)
    expect(firstAt).toBeGreaterThan(first.frozenAtMs + 900)
    await expect(captures.first()).toContainText(`Annotated · ${clock(firstAt)}`)
    // the image itself loads in the transcript (the shipped CSP allows yogurt-capture:)
    await expect.poll(() => captures.first().locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(FRAME.width)
    expect(files()).toHaveLength(1)
    expect(pngSize(join(userData, 'meetings', id, 'captures', files()[0]))).toEqual(FRAME)
    await expect(page.getByTestId('transcript-empty')).toHaveCount(0)

    // 2. the Type tool, saved mid-sentence: the other side starts talking at 5.2 s and their line is only written
    // once they finish (8.7 s), after the save. It must still land before the capture.
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.widget.state()))!.elapsedMs, { timeout: 15_000 }).toBeGreaterThan(5900)
    const second = await freeze(app)
    const box = second.overlay.locator('textarea')
    await second.overlay.keyboard.press('t')
    await second.overlay.mouse.click(300, 300)
    await expect(box).toBeFocused()
    // tool keys are letters in the box; Return is a new line
    await second.overlay.keyboard.type('Pet 1 te')
    await second.overlay.keyboard.press('Enter')
    await second.overlay.keyboard.type('second')
    await expect(box).toHaveValue('Pet 1 te\nsecond')
    await expect(second.overlay.getByTestId('teardown')).toHaveAttribute('data-tool', 'text')
    // Esc leaves the box, not the freeze; Undo then takes the whole box away in one step
    await second.overlay.keyboard.press('Escape')
    await expect(box).toHaveCount(0)
    expect((await fake<State>(app, 'teardown')).open).toBe(true)
    await second.overlay.keyboard.press('ControlOrMeta+z')
    await expect(second.overlay.getByRole('button', { name: 'Undo' })).toBeDisabled()
    // a new box, and Cmd+Return saves from inside it
    await second.overlay.mouse.click(320, 340)
    await second.overlay.keyboard.type('Login button')
    expect((await page.evaluate((id) => window.yogurt.transcript.get(id), id)).some(l => l.track === 'them')).toBe(false)
    const saveFrom = (await fake<State>(app, 'teardown')).nowMs!
    await second.overlay.keyboard.press('ControlOrMeta+Enter')
    await expect(captures).toHaveCount(2, saved)
    await expect(captures.nth(1)).toContainText('Login button')
    await expect(captures.nth(1)).not.toContainText('second')
    const secondAt = Number(await captures.nth(1).getAttribute('data-at'))
    expect(secondAt).toBeGreaterThanOrEqual(saveFrom)
    expect(secondAt).toBeLessThan(saveFrom + 15_000)
    expect(files()).toHaveLength(2)
    // their line, begun before the save and written after it, comes before the capture once it arrives
    const theirs = page.getByTestId('transcript-bubble').filter({ hasText: 'The site goes live' })
    await expect(theirs).toHaveCount(1, { timeout: 20_000 })
    expect(await theirs.evaluate((b, cap) => !!(b.compareDocumentPosition(cap!) & Node.DOCUMENT_POSITION_FOLLOWING), await captures.nth(1).elementHandle())).toBe(true)

    // 3. a highlighter stroke and a tinted rectangle; the rectangle's options come from clicking it again; the dock moves
    const marks = await freeze(app)
    const o = marks.overlay, dockBox = () => o.getByTestId('teardown-dock').boundingBox()
    await o.keyboard.press('h')
    await expect(o.getByRole('button', { name: 'Highlighter', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await scribble(o)
    // Shapes: chosen from its popover (a second click on the tool); choosing one closes it and keeps the tool
    const shapes = o.getByRole('button', { name: 'Shapes', exact: true }), pop = o.getByTestId('teardown-popover')
    await shapes.click()
    await expect(pop).toHaveCount(0)
    await shapes.click()
    for (const name of ['Line', 'Arrow', 'Rectangle', 'Ellipse', 'Step']) await expect(pop.getByRole('button', { name, exact: true })).toBeVisible()
    await pop.getByRole('button', { name: 'Arrow', exact: true }).click()
    await expect(pop).toHaveCount(0)
    await expect(shapes).toHaveAttribute('data-shape', 'arrow')
    await o.mouse.move(450, 300); await o.mouse.down(); await o.mouse.move(560, 360, { steps: 6 }); await o.mouse.up()
    // two numbered steps, one click each
    await shapes.click()
    await expect(pop.getByRole('button', { name: 'Tinted', exact: true })).toHaveCount(0)
    await pop.getByRole('button', { name: 'Step', exact: true }).click()
    await o.mouse.click(120, 400)
    await o.mouse.click(700, 150)
    // a tinted rectangle; fill is offered for it, and Esc closes the popover, not the freeze
    await shapes.click()
    await pop.getByRole('button', { name: 'Rectangle', exact: true }).click()
    await shapes.click()
    await expect(pop.getByRole('button', { name: 'Tinted', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await pop.getByRole('button', { name: 'Outline', exact: true }).click()
    await pop.getByRole('button', { name: 'Tinted', exact: true }).click()
    await o.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)
    expect((await fake<State>(app, 'teardown')).open).toBe(true)
    await o.mouse.move(400, 120); await o.mouse.down(); await o.mouse.move(520, 180, { steps: 5 }); await o.mouse.move(600, 240, { steps: 5 }); await o.mouse.up()
    await expect(o.getByRole('button', { name: 'Undo' })).toBeEnabled()
    // the grip drags the dock
    const home = (await dockBox())!
    const g = (await o.getByRole('button', { name: /^Move the tools/ }).boundingBox())!
    await o.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await o.mouse.down()
    await o.mouse.move(g.x + g.width / 2 - 150, g.y + g.height / 2 - 300, { steps: 8 }); await o.mouse.up()
    const moved = (await dockBox())!
    expect(moved.y).toBeLessThan(home.y - 200)
    await o.keyboard.press('Enter')
    await expect(captures).toHaveCount(3, saved)
    expect(files()).toHaveLength(3)
    // the steps are kept with the capture: numbers in the order they went down, at their place in the image (2x)
    const third = (await page.evaluate((id) => window.yogurt.teardown.list(id), id))[2]
    expect(third.steps).toEqual([{ n: 1, x: 240, y: 800 }, { n: 2, x: 1400, y: 300 }])

    // 4. Esc on a bare frame (or one whose marks were undone) leaves at once; with marks, the first Esc warns and the second discards
    const bare = await freeze(app)
    // the dock opens where it was left; a click on its grip puts it back
    // the shape last chosen is still chosen
    await expect(bare.overlay.getByRole('button', { name: 'Shapes', exact: true })).toHaveAttribute('data-shape', 'rect')
    const there = (await bare.overlay.getByTestId('teardown-dock').boundingBox())!
    expect(Math.abs(there.x - moved.x) + Math.abs(there.y - moved.y)).toBeLessThan(2)
    await bare.overlay.getByRole('button', { name: /^Move the tools/ }).click()
    await expect.poll(async () => (await bare.overlay.getByTestId('teardown-dock').boundingBox())!.y).toBeGreaterThan(moved.y + 200)
    await bare.overlay.keyboard.press('Escape')
    await expect.poll(() => fake<State>(app, 'teardown').then(s => s.open)).toBe(false)
    const undone = await freeze(app)
    await scribble(undone.overlay)
    await undone.overlay.keyboard.press('ControlOrMeta+z')
    await expect(undone.overlay.getByRole('button', { name: 'Undo' })).toBeDisabled()
    // nothing left on the frame after Undo: one Esc leaves
    await undone.overlay.keyboard.press('Escape')
    await expect.poll(() => fake<State>(app, 'teardown').then(s => s.open)).toBe(false)
    const marked = await freeze(app)
    await scribble(marked.overlay)
    await marked.overlay.keyboard.press('Escape')
    await expect(marked.overlay.getByText('Esc again to discard')).toBeVisible()
    expect((await fake<State>(app, 'teardown')).open).toBe(true)
    await marked.overlay.keyboard.press('Escape')
    await expect.poll(() => fake<State>(app, 'teardown').then(s => s.open)).toBe(false)
    await expect(captures).toHaveCount(3, saved)
    expect(files()).toHaveLength(3)

    // 5. the recording stops while the frame is up: the drawing still saves to that meeting, then the key is off
    const last = await freeze(app)
    await scribble(last.overlay)
    await page.getByRole('button', { name: 'Stop recording', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', /^(stopped|done)$/)
    expect((await fake<State>(app, 'teardown')).open).toBe(true)
    // key down only: the save closes the overlay for good (no recording now), before a key up could reach it
    await last.overlay.keyboard.down('Enter')
    await expect(captures).toHaveCount(4, saved)
    expect(files()).toHaveLength(4)
    await expect.poll(() => fake<State>(app, 'teardown')).toMatchObject({ open: false, registered: false, overlay: false })
    expect(await fake<boolean>(app, 'teardownFreeze')).toBe(false)
  } finally { await app.close() }
})
