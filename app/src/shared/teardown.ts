/** Teardown: freeze the screen during a recording, mark it up, keep the result in the transcript at that moment */

/** A saved, flattened capture. file is its name inside the meeting's captures folder. */
export type ScreenCapture = {
  id: number; meetingId: string
  /** where it sits in the transcript: ms into the meeting when it was saved, on the clock transcript lines use, so it
   * follows what was said while drawing (captures saved before this changed hold the freeze moment) */
  atMs: number
  /** ms into the meeting when the screen was frozen (null on captures saved before this was kept) */
  frozenAtMs: number | null
  file: string
  /** text typed onto the frame, in reading order */
  notes: string[]
  /** numbered step markers: number and centre in the saved image's pixels, so "step 2" can be found on it */
  steps: CaptureStep[]
  /** pixel size of the saved image */
  width: number; height: number
  createdAt: number
}

/** What the overlay is given to show. width and height are in display points; the image is scale times that.
 * atMs: when the screen was frozen (the capture is placed when it is saved). */
export type FrozenFrame = { token: number; meetingId: string; atMs: number; width: number; height: number; scale: number; png: Uint8Array }

export const FREEZE_SHORTCUT = 'Alt+Shift+3'

/**
 * yogurt-capture://capture/<id>: a saved capture's image (main/teardown.ts serves it; the shipped CSP lets img load it).
 * The id is in the path: a standard scheme reads a number as the host as an IPv4 address (5 → 0.0.0.5).
 */
export const CAPTURE_SCHEME = 'yogurt-capture'
export const captureUrl = (id: number): string => `${CAPTURE_SCHEME}://capture/${id}`
/** the capture id a yogurt-capture URL names, or null */
export function captureIdOf(url: string): number | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  const m = /^\/(\d{1,15})$/.exec(u.pathname)
  if (u.protocol !== `${CAPTURE_SCHEME}:` || u.hostname !== 'capture' || !m) return null
  return Number(m[1])
}

export type Annotation =
  /** tool highlighter: wide, translucent (alpha), one even width, drawn as one path so it never darkens where it crosses itself */
  | { id: string; kind: 'stroke'; tool?: 'pen' | 'highlighter'; alpha?: number; color: string; width: number; points: { x: number; y: number; p: number }[] }
  | { id: string; kind: 'text'; x: number; y: number; text: string; color: string }
  /** a drag from (x1, y1) to (x2, y2): a line, an arrow pointing at the end, or the rectangle or ellipse in that box */
  | { id: string; kind: 'shape'; shape: DragShape; x1: number; y1: number; x2: number; y2: number; color: string; fill: Fill }
  /** a numbered marker; its number is its place among the capture's steps, so removing one renumbers the rest */
  | { id: string; kind: 'step'; x: number; y: number; color: string }
export type Fill = 'tint' | 'outline'
export type DragShape = 'line' | 'arrow' | 'rect' | 'ellipse'
export type Shape = DragShape | 'step'
export const SHAPES: Shape[] = ['line', 'arrow', 'rect', 'ellipse', 'step']
/** only these have an inside to tint */
export const filled = (s: Shape): boolean => s === 'rect' || s === 'ellipse'

export const INK_COLORS = ['#FF3B30', '#FFCC00', '#007AFF', '#34C759', '#FFFFFF', '#000000'] as const
export const PEN_WIDTH = 3.5
/** the highlighter's widths (a subset of Vakil Note's 6–36), its default, and how see-through it is */
export const HIGHLIGHT_WIDTHS = [12, 24, 36] as const
export const HIGHLIGHT_WIDTH = 24
export const HIGHLIGHT_ALPHA = 0.35
export const HIGHLIGHT_COLOR = '#FFCC00'
/** a tinted shape's fill: text under it stays readable; its edge is drawn at full colour so it reads on any screen */
export const SHAPE_TINT = 0.3
export const SHAPE_EDGE = 1.5
/** lines, arrows and outlines */
export const SHAPE_WIDTH = 3
export const SHAPE_COLOR = '#FF3B30'
/** an arrow's head: long enough to read at the line's width */
export const ARROW_HEAD = 16
export const STEP_RADIUS = 12
export const TEXT_SIZE = 18
/** how close (display points) the eraser must come to a stroke's line to remove it */
export const ERASE_RADIUS = 10

/** missing or zero pressure counts as half, so a mouse draws an even line (Vakil Note's wet-ink rule) */
export const pressure = (p: number): number => (Number.isFinite(p) && p > 0 ? Math.min(p, 1) : 0.5)
export const strokeWidth = (base: number, p: number): number => base * (0.4 + 1.2 * pressure(p))

const distToSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

type XY = { x: number; y: number }
const side = (a: XY, b: XY, c: XY): number => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
/** the two segments properly cross (a fast sweep can pass over a line with neither end near it) */
const crosses = (a: XY, b: XY, c: XY, d: XY): boolean => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0

/** the size a text annotation takes on the frame; measure gives one line's width */
export function textBox(a: Extract<Annotation, { kind: 'text' }>, measure: (line: string) => number) {
  const lines = a.text.split('\n'), line = Math.round(TEXT_SIZE * 1.3), pad = 6
  const width = Math.max(...lines.map(measure), 8)
  return { x: a.x - pad, y: a.y - pad, width: width + pad * 2, height: lines.length * line + pad * 2, lines, line, pad }
}

type ShapeMark = { shape: DragShape; x1: number; y1: number; x2: number; y2: number }
const box = (a: ShapeMark) => rectFrom({ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 })
function insideShape(a: ShapeMark, p: XY): boolean {
  const b = box(a)
  if (a.shape === 'rect') return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
  const rx = b.width / 2, ry = b.height / 2
  return rx > 0 && ry > 0 && ((p.x - b.x - rx) / rx) ** 2 + ((p.y - b.y - ry) / ry) ** 2 <= 1
}
/** the shape's visible line as a polyline (an ellipse as 48 points), for the eraser */
function outlineOf(a: ShapeMark): XY[] {
  if (a.shape === 'line' || a.shape === 'arrow') return [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }]
  const b = box(a)
  if (a.shape === 'rect') return [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }, { x: b.x, y: b.y }]
  const rx = b.width / 2, ry = b.height / 2
  return Array.from({ length: 49 }, (_, i) => ({ x: b.x + rx + rx * Math.cos(i / 48 * Math.PI * 2), y: b.y + ry + ry * Math.sin(i / 48 * Math.PI * 2) }))
}

/** Whole-object eraser: does a sweep from a to b come within reach of this annotation? */
export function eraserHits(a: Annotation, from: { x: number; y: number }, to: { x: number; y: number }, measure: (line: string) => number): boolean {
  if (a.kind === 'step') return distToSegment(a.x, a.y, from.x, from.y, to.x, to.y) <= STEP_RADIUS + ERASE_RADIUS / 2
  if (a.kind === 'shape') {
    const tinted = filled(a.shape) && a.fill === 'tint'
    const reach = ERASE_RADIUS + (tinted ? SHAPE_EDGE : SHAPE_WIDTH) / 2
    if (tinted && [from, to].some(p => insideShape(a, p))) return true
    const path = outlineOf(a)
    return path.some((p, i) => {
      if (i === 0) return false
      const q = path[i - 1]
      return distToSegment(from.x, from.y, p.x, p.y, q.x, q.y) <= reach || distToSegment(to.x, to.y, p.x, p.y, q.x, q.y) <= reach
        || distToSegment(p.x, p.y, from.x, from.y, to.x, to.y) <= reach || crosses(from, to, q, p)
    })
  }
  if (a.kind === 'text') {
    const b = textBox(a, measure)
    for (const p of [from, to]) if (p.x >= b.x - ERASE_RADIUS && p.x <= b.x + b.width + ERASE_RADIUS && p.y >= b.y - ERASE_RADIUS && p.y <= b.y + b.height + ERASE_RADIUS) return true
    const x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height
    const corners: XY[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
    return corners.some((c, i) => crosses(from, to, c, corners[(i + 1) % 4]))
  }
  const reach = ERASE_RADIUS + a.width / 2, pts = a.points
  if (pts.length === 1) return distToSegment(pts[0].x, pts[0].y, from.x, from.y, to.x, to.y) <= reach
  for (let i = 1; i < pts.length; i++) {
    // either end of the sweep near this segment, or either end of the segment near the sweep
    if (distToSegment(from.x, from.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= reach) return true
    if (distToSegment(to.x, to.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= reach) return true
    if (distToSegment(pts[i].x, pts[i].y, from.x, from.y, to.x, to.y) <= reach) return true
    if (distToSegment(pts[i - 1].x, pts[i - 1].y, from.x, from.y, to.x, to.y) <= reach) return true
    if (crosses(from, to, pts[i - 1], pts[i])) return true
  }
  return false
}

/** typed text in reading order: top to bottom, then left to right */
export const notesOf = (list: Annotation[]): string[] =>
  list.filter((a): a is Extract<Annotation, { kind: 'text' }> => a.kind === 'text' && !!a.text.trim())
    .sort((a, b) => a.y - b.y || a.x - b.x).map(a => a.text.trim())

/** an on-screen canvas, or the offscreen one a save flattens into */
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Draws the annotations; k scales display points to the target's pixels (1 on screen, the display's scale when saving) */
export function drawAnnotations(g: Ctx2D, list: Annotation[], k: number, skipId?: string) {
  const steps = stepNumbers(list)
  for (const a of list) {
    if (a.id === skipId) continue
    if (a.kind === 'shape') { drawShape(g, a, k); continue }
    if (a.kind === 'step') { drawStep(g, a, (steps.get(a.id) ?? 0), k); continue }
    if (a.kind === 'stroke' && a.tool === 'highlighter') { drawHighlight(g, a, k); continue }
    if (a.kind === 'stroke') {
      g.strokeStyle = g.fillStyle = a.color; g.lineCap = 'round'; g.lineJoin = 'round'
      const pts = a.points
      if (pts.length === 1) { g.beginPath(); g.arc(pts[0].x * k, pts[0].y * k, strokeWidth(a.width, pts[0].p) * k / 2, 0, Math.PI * 2); g.fill(); continue }
      for (let i = 1; i < pts.length; i++) {
        g.lineWidth = strokeWidth(a.width, pts[i].p) * k
        g.beginPath(); g.moveTo(pts[i - 1].x * k, pts[i - 1].y * k); g.lineTo(pts[i].x * k, pts[i].y * k); g.stroke()
      }
    } else if (a.text.trim()) {
      g.font = `600 ${TEXT_SIZE * k}px -apple-system, "Segoe UI", system-ui, sans-serif`; g.textBaseline = 'top'
      const b = textBox(a, line => g.measureText(line).width / k)
      // a pill behind the words so they read on any screen: dark behind light ink, light behind dark
      const dark = a.color === '#000000'
      g.fillStyle = dark ? 'rgba(255,255,255,0.92)' : 'rgba(17,24,32,0.82)'
      g.beginPath(); g.roundRect(b.x * k, b.y * k, b.width * k, b.height * k, 8 * k); g.fill()
      g.fillStyle = a.color
      b.lines.forEach((line, i) => g.fillText(line, a.x * k, (a.y + i * b.line) * k))
    }
  }
}

/** a highlighter stroke as one path at one alpha, so where it overlaps itself it stays the same tint */
export function drawHighlight(g: Ctx2D, a: { color: string; width: number; alpha?: number; points: { x: number; y: number }[] }, k: number) {
  const pts = a.points
  if (!pts.length) return
  g.save()
  g.globalAlpha = a.alpha ?? HIGHLIGHT_ALPHA; g.strokeStyle = g.fillStyle = a.color; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = a.width * k
  g.beginPath()
  if (pts.length === 1) { g.arc(pts[0].x * k, pts[0].y * k, a.width * k / 2, 0, Math.PI * 2); g.fill() }
  else { g.moveTo(pts[0].x * k, pts[0].y * k); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x * k, pts[i].y * k); g.stroke() }
  g.restore()
}

export function drawShape(g: Ctx2D, a: ShapeMark & { color: string; fill: Fill }, k: number) {
  g.save()
  g.strokeStyle = g.fillStyle = a.color; g.lineJoin = 'round'; g.lineCap = 'round'; g.lineWidth = SHAPE_WIDTH * k
  const b = box(a)
  if (a.shape === 'line' || a.shape === 'arrow') {
    const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1), len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1)
    const head = a.shape === 'arrow' ? Math.min(ARROW_HEAD, len * 0.6) : 0
    // the shaft stops inside the head, so the tip stays sharp
    const ex = a.x2 - Math.cos(ang) * head * 0.6, ey = a.y2 - Math.sin(ang) * head * 0.6
    g.beginPath(); g.moveTo(a.x1 * k, a.y1 * k); g.lineTo(ex * k, ey * k); g.stroke()
    if (head) {
      const w = 0.5
      g.beginPath(); g.moveTo(a.x2 * k, a.y2 * k)
      g.lineTo((a.x2 - Math.cos(ang - w) * head) * k, (a.y2 - Math.sin(ang - w) * head) * k)
      g.lineTo((a.x2 - Math.cos(ang + w) * head) * k, (a.y2 - Math.sin(ang + w) * head) * k)
      g.closePath(); g.fill()
    }
  } else {
    const path = () => {
      g.beginPath()
      if (a.shape === 'rect') g.rect(b.x * k, b.y * k, b.width * k, b.height * k)
      else g.ellipse((b.x + b.width / 2) * k, (b.y + b.height / 2) * k, b.width / 2 * k, b.height / 2 * k, 0, 0, Math.PI * 2)
    }
    if (a.fill === 'tint') { g.globalAlpha = SHAPE_TINT; path(); g.fill(); g.globalAlpha = 0.9; g.lineWidth = SHAPE_EDGE * k }
    path(); g.stroke()
  }
  g.restore()
}

/** light inks get dark digits; dark inks, white ones */
const LIGHT = new Set(['#FFCC00', '#FFFFFF', '#34C759'])
export function drawStep(g: Ctx2D, a: { x: number; y: number; color: string }, n: number, k: number) {
  const digit = LIGHT.has(a.color.toUpperCase()) ? '#111820' : '#FFFFFF'
  g.save()
  g.beginPath(); g.arc(a.x * k, a.y * k, STEP_RADIUS * k, 0, Math.PI * 2)
  g.fillStyle = a.color; g.fill()
  // a thin ring in the digit's colour, so the disc stands off a screen of the same colour
  g.lineWidth = 1.5 * k; g.strokeStyle = digit; g.globalAlpha = 0.85; g.stroke(); g.globalAlpha = 1
  g.fillStyle = digit; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = `700 ${(n > 9 ? 12 : 14) * k}px -apple-system, "Segoe UI", system-ui, sans-serif`
  g.fillText(String(n), a.x * k, (a.y + 0.5) * k)
  g.restore()
}

/** each step's number: its place among the steps, in the order they were put down (1, 2, 3 ... with no gaps) */
export function stepNumbers(list: Annotation[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const a of list) if (a.kind === 'step') out.set(a.id, out.size + 1)
  return out
}
/** the steps as saved with a capture: number and centre, in the saved image's pixels (k: its scale) */
export const stepsOf = (list: Annotation[], k: number): CaptureStep[] =>
  list.filter((a): a is Extract<Annotation, { kind: 'step' }> => a.kind === 'step').map((a, i) => ({ n: i + 1, x: Math.round(a.x * k), y: Math.round(a.y * k) }))
export type CaptureStep = { n: number; x: number; y: number }

/** Shift: lines and arrows at 45° steps, rectangles and ellipses square */
export function constrain(shape: Shape, from: XY, to: XY): XY {
  const dx = to.x - from.x, dy = to.y - from.y
  if (shape === 'line' || shape === 'arrow') {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy)
    return { x: from.x + Math.cos(ang) * len, y: from.y + Math.sin(ang) * len }
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy))
  return { x: from.x + Math.sign(dx || 1) * side, y: from.y + Math.sign(dy || 1) * side }
}

/** the rectangle a drag from a to b makes, whichever way it went */
export const rectFrom = (a: XY, b: XY) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) })
