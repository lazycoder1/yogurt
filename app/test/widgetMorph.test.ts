import { describe, expect, it } from 'vitest'
import { notchLayout, QUIET_CONTROL, QUIET_HEIGHT, QUIET_MARGIN, QUIET_WIDTH, WidgetIntent, widgetContains, widgetLayout, widgetSettings, widgetSizedPill } from '../src/shared/widgetMorph'
import { WidgetModel } from '../src/main/widgetModel'

it('keeps a wider scaled notch inside the native click target limit', () => {
  const display = { id: 1, bounds: { x: 0, y: 0, width: 3456, height: 2234 } }
  const camera = { displayId: 1, left: 1543, right: 1913, height: 64 }
  const layout = notchLayout(display, camera)!
  expect(layout.open.width).toBe(600)
  expect(layout.bounds.x + layout.notch!.x).toBe(camera.left)
  expect(layout.open.height).toBe(328)
  expect(layout.bounds.height).toBe(layout.open.height)
  expect(layout.pill.height).toBe(70)
})

describe('recorder hover intent', () => {
  it('opens after 220ms of rest and closes 480ms after leaving', () => {
    const intent = new WidgetIntent()
    intent.enter(0)
    expect(intent.tick(219)).toBeNull()
    intent.move(100)
    expect(intent.tick(319)).toBeNull()
    expect(intent.tick(320)).toBe(true)
    intent.leave(400)
    expect(intent.tick(879)).toBeNull()
    expect(intent.tick(880)).toBe(false)
  })
  it('cancels leaving on reentry and waits 650ms after a drag', () => {
    const intent = new WidgetIntent()
    intent.enter(0); intent.tick(220); intent.leave(300); intent.enter(400)
    expect(intent.tick(1000)).toBeNull()
    intent.leave(1000); intent.tick(1480)
    intent.enter(1500); intent.press()
    expect(intent.tick(2000)).toBeNull()
    intent.release(2000, true)
    expect(intent.tick(2649)).toBeNull()
    expect(intent.tick(2650)).toBe(true)
  })
  it('blocks closing during a press and post-drag quiet, including cancellation outside', () => {
    const intent = new WidgetIntent()
    intent.enter(0); intent.tick(220); intent.press(); intent.leave(300)
    expect(intent.tick(1000)).toBeNull()
    intent.release(1000, true)
    expect(intent.tick(1649)).toBeNull()
    expect(intent.tick(1650)).toBe(false)
  })
  it.each([false, true])('keeps an open card open through dragging and release, warning=%s', warning => {
    const intent = new WidgetIntent()
    intent.warning = warning
    intent.enter(0); intent.tick(220); intent.press(); intent.leave(300)
    expect(intent.tick(1000)).toBeNull()
    expect(intent.open).toBe(true)
    intent.enter(1100); intent.release(1200, true)
    expect(intent.tick(2000)).toBeNull()
    expect(intent.open).toBe(true)
  })
  it('shows a warning without hover and keeps it open until the warning clears', () => {
    const intent = new WidgetIntent()
    intent.warning = true
    expect(intent.tick(0)).toBe(true)
    intent.leave(100)
    expect(intent.tick(1000)).toBeNull()
    intent.warning = false; intent.leave(1000)
    expect(intent.tick(1480)).toBe(false)
  })
})

describe('recorder geometry', () => {
  const area = { x: -1200, y: -100, width: 1200, height: 900 }
  it('makes the window the capsule plus its shadow margin, and nothing more', () => {
    const pill = { x: -500, y: 200, width: QUIET_WIDTH, height: QUIET_HEIGHT }, result = widgetLayout(pill, area)
    expect(QUIET_MARGIN).toBe(6)
    expect(result.bounds).toEqual({ x: -506, y: 194, width: 48, height: 108 })
    expect(result.pill).toEqual({ x: 6, y: 6, width: 36, height: 96 })
    expect(result.open).toEqual(result.pill)
    expect(result.up).toBe(false)
  })
  it.each([[-1200, -100], [-36, -100], [-1200, 704], [-36, 704], [-9999, 9999]])('keeps a capsule at %i,%i whole on the work area, its shadow trimmed there', (x, y) => {
    const result = widgetLayout({ x, y, width: QUIET_WIDTH, height: QUIET_HEIGHT }, area)
    const pill = { x: result.bounds.x + result.pill.x, y: result.bounds.y + result.pill.y }
    expect(pill.x).toBe(Math.max(-1200, Math.min(-36, x)))
    expect(pill.y).toBe(Math.max(-100, Math.min(704, y)))
    expect(result.bounds.x).toBeGreaterThanOrEqual(area.x)
    expect(result.bounds.y).toBeGreaterThanOrEqual(area.y)
    expect(result.bounds.x + result.bounds.width).toBeLessThanOrEqual(area.x + area.width)
    expect(result.bounds.y + result.bounds.height).toBeLessThanOrEqual(area.y + area.height)
    expect(result.bounds.width).toBeLessThanOrEqual(QUIET_WIDTH + 2 * QUIET_MARGIN)
    expect(result.bounds.height).toBeLessThanOrEqual(QUIET_HEIGHT + 2 * QUIET_MARGIN)
  })
  it('fits a work area smaller than the capsule', () => {
    const result = widgetLayout({ x: 80, y: 130, width: QUIET_WIDTH, height: QUIET_HEIGHT }, { x: 0, y: 0, width: 30, height: 60 })
    expect(result.bounds).toEqual({ x: 0, y: 0, width: 30, height: 60 })
    expect(result.pill).toEqual({ x: 0, y: 0, width: 30, height: 60 })
  })
  it('excludes transparent corners and includes the full animated surface', () => {
    const surface = { x: 200, y: 10, width: 118, height: 42, radius: 10 }
    expect(widgetContains(surface, 200, 10)).toBe(false)
    expect(widgetContains(surface, 205, 15)).toBe(true)
    expect(widgetContains(surface, 190, 30)).toBe(false)
    expect(widgetContains({ ...surface, x: 0, width: 340, height: 390, radius: 16 }, 190, 300)).toBe(true)
  })
})

it('offers Settings only for missing microphone or call audio', () => {
  const model = new WidgetModel()
  model.start({ id: 'meeting', title: 'Review', startedAt: 0 })
  expect(widgetSettings(model.view(0)!.note)).toBeNull()
  model.warn('falling-behind')
  expect(widgetSettings(model.view(0)!.note)).toBeNull()
  model.warn('no-system-audio')
  expect(widgetSettings(model.view(0)!.note)).toBe('systemAudio')
  model.warn('no-mic')
  expect(widgetSettings(model.view(0)!.note)).toBe('mic')
  model.hiccup(0)
  expect(widgetSettings(model.view(1)!.note)).toBeNull()
  expect(widgetSettings(model.view(4001)!.note)).toBe('mic')
})

describe('the minimised capsule', () => {
  it('is a small vertical capsule of three 28pt controls, and only that', () => {
    expect(QUIET_CONTROL).toBe(28)
    // 4pt inset either side of a 28pt control; three controls, 2pt apart, inside 4pt top and bottom
    expect(QUIET_WIDTH).toBe(36)
    expect(QUIET_HEIGHT).toBe(4 + 28 + 2 + 28 + 2 + 28 + 4)
    expect(QUIET_HEIGHT).toBeGreaterThan(2 * QUIET_WIDTH)
  })
  it('keeps the right edge and the top when it takes its size', () => {
    const area = { x: 0, y: 0, width: 1200, height: 800 }
    // an older, larger pill remembered from before: the capsule keeps its right edge on screen
    const older = widgetLayout({ x: 1146, y: 300, width: 42, height: 102 }, area)
    const capsule = widgetSizedPill(older, QUIET_WIDTH, QUIET_HEIGHT)
    expect(capsule).toMatchObject({ width: 36, height: 96, y: older.pill.y })
    expect(capsule.x + capsule.width).toBe(older.pill.x + older.pill.width)
    // a bigger size is not cut to the old window: the window refits around it
    expect(widgetSizedPill(widgetLayout({ x: 500, y: 300, width: 36, height: 96 }, area), 60, 140)).toEqual({ x: 6 + 36 - 60, y: 6, width: 60, height: 140 })
  })
  it('takes clicks across its whole rounded body, never its transparent corners', () => {
    const surface = { x: 0, y: 0, width: QUIET_WIDTH, height: QUIET_HEIGHT, radius: QUIET_WIDTH / 2 }
    expect(widgetContains(surface, 18, 48)).toBe(true)
    expect(widgetContains(surface, 18, 2)).toBe(true)
    expect(widgetContains(surface, 1, 1)).toBe(false)
    expect(widgetContains(surface, 35, 95)).toBe(false)
  })
})
