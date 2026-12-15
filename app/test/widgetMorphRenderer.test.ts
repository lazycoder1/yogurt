import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useQuietPill, useWidgetMorph } from '../src/renderer/src/windows/widgetMorph'
import { notchLayout, QUIET_HEIGHT, QUIET_WIDTH, widgetLayout } from '../src/shared/widgetMorph'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(), useEffect: vi.fn(), useLayoutEffect: vi.fn(), useRef: vi.fn(), useState: vi.fn(),
}))
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })

/** The minimised capsule, mounted against a window whose remembered pill is `pill`. */
function capsule(pill = { x: 500, y: 100, width: QUIET_WIDTH, height: QUIET_HEIGHT }, area = { x: 0, y: 0, width: 1200, height: 900 }) {
  const layout = widgetLayout(pill, area)
  vi.mocked(useRef).mockImplementation(value => ({ current: value }))
  const card = { style: {} as Record<string, string> }
  const widget = { surface: vi.fn(), size: vi.fn(), pressed: vi.fn() }
  vi.stubGlobal('window', { yogurt: { widget } })
  const presses = useQuietPill({ current: card as unknown as HTMLDivElement }, layout)
  const fit = vi.mocked(useLayoutEffect).mock.lastCall![0]
  return { card, widget, layout, presses, fit }
}

it('sits at the pill\'s place at its fixed size and takes clicks over its whole rounded body', () => {
  const m = capsule()
  m.fit()
  expect(m.card.style).toMatchObject({ left: `${m.layout.pill.x}px`, top: `${m.layout.pill.y}px`, width: '36px', height: '96px', visibility: 'visible' })
  // already the remembered size: nothing to tell the window
  expect(m.widget.size).not.toHaveBeenCalled()
  expect(m.widget.surface).toHaveBeenLastCalledWith({ ...m.layout.pill, radius: 18 })
})

it('tells the window its size when an older, larger pill was remembered, keeping that pill\'s right edge', () => {
  const m = capsule({ x: 1146, y: 300, width: 42, height: 102 })
  m.fit()
  expect(m.widget.size).toHaveBeenCalledWith(36, 96)
  expect(parseFloat(m.card.style.left) + 36).toBe(m.layout.pill.x + m.layout.pill.width)
  expect(m.card.style.top).toBe(`${m.layout.pill.y}px`)
})

it('never opens: no hover state, no animation frames, and a press only holds the window while it lasts', () => {
  const m = capsule({ x: 1146, y: 300, width: 42, height: 102 })
  expect(useState).not.toHaveBeenCalled()
  expect(useEffect).not.toHaveBeenCalled()
  // a stray release (the window-wide pointerup after a button click) says nothing
  m.presses.release(false)
  expect(m.widget.pressed).not.toHaveBeenCalled()
  m.presses.press()
  // the window's drag owns its size while pressed
  m.fit()
  expect(m.widget.size).not.toHaveBeenCalled()
  m.presses.release(true)
  expect(m.widget.pressed.mock.calls).toEqual([[true], [false]])
  m.presses.release(false)
  expect(m.widget.pressed).toHaveBeenCalledTimes(2)
})

it.each([false, true])('fits the compact notch when the clock gains a digit, including while expanded (open %s)', open => {
  const layout = notchLayout({ id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } }, { displayId: 1, left: 663, right: 848, height: 32 })!
  vi.mocked(useRef).mockImplementation(value => ({ current: value }))
  vi.mocked(useState).mockReturnValueOnce([open, vi.fn()])
  let width = 298, resized = () => {}
  const ears = { getBoundingClientRect: () => ({ width }) }
  const root = { style: { setProperty: vi.fn() }, querySelector: () => ears }
  const card = { parentElement: root, getBoundingClientRect: () => ({ ...layout.pill, width }) }
  const surface = vi.fn()
  vi.stubGlobal('window', { yogurt: { widget: { surface } } })
  vi.stubGlobal('getComputedStyle', () => ({ borderBottomLeftRadius: '12px' }))
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback } observe() {} disconnect() {} })
  useWidgetMorph({ current: card as unknown as HTMLDivElement }, layout, false, '1:37', false)
  vi.mocked(useLayoutEffect).mock.lastCall![0]()
  expect(root.style.setProperty).toHaveBeenCalledWith('--compact-width', '298px')
  width = 318.75
  resized()
  expect(root.style.setProperty).toHaveBeenCalledWith('--compact-width', '318.75px')
  expect(surface).toHaveBeenLastCalledWith({ ...layout.pill, width, radius: 12, notch: true })
})
