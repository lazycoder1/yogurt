import type { WidgetView } from './types'

export type WidgetRect = { x: number; y: number; width: number; height: number }
export type WidgetSurface = WidgetRect & { radius: number; notch?: true }
export type WidgetLayout = { bounds: WidgetRect; pill: WidgetRect; open: WidgetRect; up: boolean; notch?: WidgetRect }

const MAX_CARD_HEIGHT = 446
export const MAX_WIDGET_SURFACE = 600
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

/** Inner edges of the two safe menu-bar areas, relative to the built-in display in points. */
export type DisplayNotch = { displayId: number; left: number; right: number; height: number }

export function notchLayout(display: { id: number; bounds: WidgetRect }, notch: DisplayNotch | null): WidgetLayout | null {
  if (!notch || notch.displayId !== display.id) return null
  const { left, right, height } = notch, area = display.bounds
  // Keep 8pt between the mark and camera. The renderer fits the other ear to the clock.
  const markEar = 11 + 20 + 8, firstReadoutEar = 74
  if (right <= left || height <= 0) return null
  const cameraWidth = right - left
  const width = Math.min(area.width, MAX_WIDGET_SURFACE, Math.ceil(cameraWidth) + 2 * 128)
  const x = clamp(Math.round((left + right - width) / 2), 0, area.width - width)
  if (left - x < markEar || x + width - right < firstReadoutEar) return null
  // 240pt of wrapped transcript, plus a 24pt status row when needed.
  const bounds = { x: area.x + x, y: area.y, width, height: Math.ceil(height) + 264 }
  return { bounds, up: false, notch: { x: left - x, y: 0, width: cameraWidth, height },
    pill: { x: left - x - markEar, y: 0, width: markEar + cameraWidth + firstReadoutEar, height: height + 6 },
    open: { x: 0, y: 0, width, height: bounds.height } }
}

/**
 * The recorder's window is the capsule itself plus room for its shadow, kept on the work area: nothing opens from
 * it any more, so no transparent space around it covers other apps' windows.
 */
export const QUIET_MARGIN = 6
export function widgetLayout(pill: WidgetRect, area: WidgetRect): WidgetLayout {
  const width = Math.min(pill.width, area.width), height = Math.min(pill.height, area.height)
  const x = clamp(pill.x, area.x, area.x + area.width - width), y = clamp(pill.y, area.y, area.y + area.height - height)
  const left = Math.max(area.x, x - QUIET_MARGIN), top = Math.max(area.y, y - QUIET_MARGIN)
  const bounds = { x: left, y: top, width: Math.min(area.x + area.width, x + width + QUIET_MARGIN) - left, height: Math.min(area.y + area.height, y + height + QUIET_MARGIN) - top }
  const local = { x: x - left, y: y - top, width, height }
  return { bounds, pill: local, open: local, up: false }
}

/**
 * The minimised recorder is a small vertical capsule of three 28pt controls, top to bottom: the voice level (a click
 * opens the meeting), stop, and the screen freeze. No transcript, title or clock, and it never grows on hover.
 */
export const QUIET_CONTROL = 28
const QUIET_PAD = 4, QUIET_GAP = 2
export const QUIET_WIDTH = QUIET_CONTROL + 2 * QUIET_PAD
export const QUIET_HEIGHT = 3 * QUIET_CONTROL + 2 * QUIET_GAP + 2 * QUIET_PAD

/** The pill at a new size, in window coordinates: its right edge and top stay put (the window then refits). */
export function widgetSizedPill({ pill }: WidgetLayout, measured: number, measuredHeight = pill.height): WidgetRect {
  const width = Math.round(measured), height = Math.round(measuredHeight)
  return { x: pill.x + pill.width - width, y: pill.y, width, height }
}

/** Where the notch's card takes its room in the window. */
export function widgetExpanded(layout: WidgetLayout, warning: boolean): WidgetRect {
  const width = Math.min(layout.open.width, layout.bounds.width)
  const height = Math.min(warning ? MAX_CARD_HEIGHT : 390, layout.open.height, layout.bounds.height)
  return {
    x: clamp(layout.open.x, 0, layout.bounds.width - width),
    y: clamp(layout.open.y + (layout.up ? layout.open.height - height : 0), 0, layout.bounds.height - height),
    width, height,
  }
}

export function widgetContains(rect: WidgetSurface, x: number, y: number): boolean {
  if (x < rect.x || y < rect.y || x > rect.x + rect.width || y > rect.y + rect.height) return false
  const radius = Math.min(rect.radius, rect.width / 2, rect.height / 2)
  if (rect.notch && y < rect.y + radius) return true
  const dx = x - clamp(x, rect.x + radius, rect.x + rect.width - radius)
  const dy = y - clamp(y, rect.y + radius, rect.y + rect.height - radius)
  return dx * dx + dy * dy <= radius * radius
}

export const widgetSettings = (note: WidgetView['note']) => note?.code === 'no-mic' ? 'mic' : note?.code === 'no-system-audio' ? 'systemAudio' : null

/** Hover deadlines stop during a press and wait for quiet after a drag. */
export class WidgetIntent {
  open = false
  over = false
  pressed = false
  warning = false
  quiet = 0
  due: { at: number; open: boolean } | null = null
  enter(now: number) { this.over = true; this.due = !this.pressed && !this.open ? { at: Math.max(now + 220, this.quiet), open: true } : null }
  move(now: number) { if (!this.open && !this.pressed) this.enter(now) }
  leave(now: number) { this.over = false; this.due = !this.pressed && this.open && !this.warning ? { at: Math.max(now + 480, this.quiet), open: false } : null }
  press() { this.pressed = true; this.due = null }
  release(now: number, dragged: boolean) { this.pressed = false; if (dragged) this.quiet = now + 650; this.over ? this.enter(now) : this.leave(now) }
  tick(now: number) {
    if (this.pressed) return null
    if (this.warning && !this.open) { this.open = true; this.due = null; return true }
    if (!this.due || now < this.due.at) return null
    const next = this.warning || this.due.open
    this.due = null
    if (next === this.open) return null
    this.open = next
    return next
  }
}
