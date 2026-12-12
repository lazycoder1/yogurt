import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { t } from '../../../shared/i18n'
import { constrain, drawAnnotations, drawHighlight, drawShape, eraserHits, filled, HIGHLIGHT_ALPHA, HIGHLIGHT_COLOR, HIGHLIGHT_WIDTH, HIGHLIGHT_WIDTHS, INK_COLORS, notesOf, PEN_WIDTH, SHAPE_COLOR, SHAPES, stepsOf, strokeWidth, TEXT_SIZE, type Annotation, type DragShape, type Fill, type FrozenFrame, type Shape } from '../../../shared/teardown'
import { TEARDOWN_TOOLS, type TeardownTool } from '../../../shared/teardownShortcuts'
import '../teardown.css'

type Tool = TeardownTool
type Point = { x: number; y: number; p: number }
type Shown = Omit<FrozenFrame, 'png'> & { image: ImageBitmap }
/** the dock's tools in order, and their keys (letter, and place for the digit): the Keyboard shortcuts sheet reads the same list */
const TOOLS = TEARDOWN_TOOLS
/** tools that open a popover (shape, fill, width, colour) when clicked again */
const HAS_POPOVER: Tool[] = ['highlighter', 'shapes']
/** the shape and fill last chosen, kept for the next freeze */
const SHAPE_KEY = 'yogurt.teardown.shape.v1'
const readShape = (): { shape: Shape; fill: Fill } => {
  try {
    const v = JSON.parse(localStorage.getItem(SHAPE_KEY) ?? 'null') as { shape?: unknown; fill?: unknown } | null
    return { shape: SHAPES.includes(v?.shape as Shape) ? v!.shape as Shape : 'rect', fill: v?.fill === 'outline' ? 'outline' : 'tint' }
  } catch { return { shape: 'rect', fill: 'tint' } }
}
const writeShape = (v: { shape: Shape; fill: Fill }) => { try { localStorage.setItem(SHAPE_KEY, JSON.stringify(v)) } catch { /* kept for this freeze */ } }
/** where the person last put the dock, as fractions of the room it has to move in (so it fits any display) */
const DOCK_KEY = 'yogurt.teardown.dock-position.v1'
type DockAt = { x: number; y: number }
const readDock = (): DockAt | null => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(DOCK_KEY) ?? 'null')
    const d = v as DockAt | null
    return d && [d.x, d.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ? { x: d.x, y: d.y } : null
  } catch { return null }
}
const writeDock = (d: DockAt | null) => { try { if (d) localStorage.setItem(DOCK_KEY, JSON.stringify(d)); else localStorage.removeItem(DOCK_KEY) } catch { /* the place still holds for this freeze */ } }

// Icons: pen, eraser, undo, redo and grip are Vakil Note's own (release-site/design/icons, used with the owner's
// permission); the highlighter is Vakil Note's dock marker, its nib in the current colour. Type and the shapes are drawn here.
const PATHS: Record<'pen' | 'text' | 'eraser' | 'undo' | 'redo', string[]> = {
  pen: ['M16.5 3.5l4 4L8 20H4v-4z', 'M14 6l4 4'],
  text: ['M5 6V5h14v1', 'M12 5v14', 'M9 19h6'],
  eraser: ['M8 20h12', 'M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8z', 'M9 11l5 5'],
  undo: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
}
const ShapeIcon = ({ shape }: { shape: Shape }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shape === 'line' && <path d="M5 19L19 5" />}
    {shape === 'arrow' && <><path d="M5 19L17.5 6.5" /><path d="M10.5 5.5h8v8" /></>}
    {shape === 'rect' && <rect className="td-rect-fill" x="4" y="5.5" width="16" height="13" rx="2" />}
    {shape === 'ellipse' && <ellipse className="td-rect-fill" cx="12" cy="12" rx="8.5" ry="6.5" />}
    {shape === 'step' && <><circle cx="12" cy="12" r="8.5" fill="var(--ink)" stroke="none" /><text x="12" y="15.6" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#fff" stroke="none">1</text></>}
  </svg>
)
const Icon = ({ name }: { name: keyof typeof PATHS | 'highlighter' | 'grip' }) => {
  if (name === 'highlighter') return (
    <svg className="td-marker" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(32 12 12)"><rect x="7" y="2" width="10" height="12" rx="2" fill="currentColor" /><path className="td-marker-nib" d="M8 15h8v3l-7 4v-5z" /></g></svg>)
  if (name === 'grip') return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{[7, 12, 17].flatMap(y => [9, 15].map(x => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" />))}</svg>)
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name].map(d => <path key={d} d={d} />)}</svg>)
}
/** the small line of ink under the pen and the highlighter, in the colour each draws with */
const Ink = () => <svg className="td-ink" viewBox="0 0 32 9" aria-hidden="true"><path d="M2 6 Q9 1 16 5 T30 4" /></svg>
let nextId = 0
const newId = () => `a${++nextId}`

/**
 * The freeze overlay: the captured screen fills the window, and the person draws on it. Pen is ready from the first
 * pointer down; Return saves into the meeting's transcript, Esc leaves. Annotations stay objects until Save flattens them.
 */
export function Teardown() {
  const [frame, setFrame] = useState<Shown | null>(null)
  const [list, setList] = useState<Annotation[]>([])
  const [tool, setTool] = useState<Tool>('pen')
  /** each inking tool keeps its own colour; typed text uses the pen's */
  const [inks, setInks] = useState<Record<'pen' | 'highlighter' | 'shapes', string>>({ pen: INK_COLORS[0], highlighter: HIGHLIGHT_COLOR, shapes: SHAPE_COLOR })
  const [hlWidth, setHlWidth] = useState<number>(HIGHLIGHT_WIDTH)
  const [{ shape, fill }, setShapeChoice] = useState(readShape)
  const chooseShape = (next: { shape: Shape; fill: Fill }) => { setShapeChoice(next); writeShape(next) }
  const [popover, setPopover] = useState<'highlighter' | 'shapes' | null>(null)
  const [dockAt, setDockAt] = useState<DockAt | null>(readDock)
  const [editing, setEditing] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const savingRef = useRef(false)
  /** the text box being typed in, and what its text was when editing began (null: a new box) */
  const editingRef = useRef<{ id: string; before: string | null } | null>(null)
  const past = useRef<Annotation[][]>([]), future = useRef<Annotation[][]>([])
  const [, bump] = useState(0)
  const base = useRef<HTMLCanvasElement>(null), ink = useRef<HTMLCanvasElement>(null), wet = useRef<HTMLCanvasElement>(null), field = useRef<HTMLTextAreaElement>(null)
  const area = useRef<HTMLDivElement>(null), dock = useRef<HTMLDivElement>(null)
  const stroke = useRef<{ id: number; tool: 'pen' | 'highlighter'; points: Point[] } | null>(null)
  const box = useRef<{ id: number; shape: DragShape; from: Point; to: Point } | null>(null)
  const sweep = useRef<{ id: number; last: { x: number; y: number }; recorded: boolean } | null>(null)
  const grip = useRef<{ id: number; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null)
  const listRef = useRef(list); listRef.current = list
  const frameRef = useRef(frame); frameRef.current = frame
  const color = tool === 'highlighter' ? inks.highlighter : tool === 'shapes' ? inks.shapes : inks.pen
  const measure = useCallback((line: string) => {
    const g = ink.current?.getContext('2d'); if (!g) return line.length * TEXT_SIZE * 0.55
    g.save(); g.font = `600 ${TEXT_SIZE}px -apple-system, "Segoe UI", system-ui, sans-serif`
    const w = g.measureText(line).width; g.restore(); return w
  }, [])

  /** every change goes through here so Undo has the list as it was */
  const change = useCallback((next: Annotation[], record = true) => {
    if (record) { past.current.push(listRef.current); future.current = []; bump(n => n + 1) }
    listRef.current = next; setList(next)
  }, [])
  const undo = useCallback(() => {
    const prev = past.current.pop(); if (!prev) return
    editingRef.current = null; future.current.push(listRef.current); listRef.current = prev; setList(prev); setEditing(null); bump(n => n + 1)
  }, [])
  const redo = useCallback(() => {
    const next = future.current.pop(); if (!next) return
    editingRef.current = null; past.current.push(listRef.current); listRef.current = next; setList(next); setEditing(null); bump(n => n + 1)
  }, [])

  // a new frame: draw it, and only then ask main to put the window on screen. No frame: the freeze ended, let it go.
  useEffect(() => {
    let alive = true, loading = 0
    const load = async () => {
      const mine = ++loading
      const f = await window.yogurt.teardown.frame()
      if (!alive || mine !== loading) return
      if (!f) { setFrame(old => { old?.image.close(); return null }); return }
      if (frameRef.current?.token === f.token) return
      let image: ImageBitmap
      // an ImageBitmap, not an <img> on a blob: URL, which the shipped CSP does not allow
      try { image = await createImageBitmap(new Blob([f.png as BlobPart], { type: 'image/png' })) } catch { if (alive) window.yogurt.teardown.cancel(f.token); return }
      if (!alive || mine !== loading) { image.close(); return }
      past.current = []; future.current = []; stroke.current = null; box.current = null; sweep.current = null; grip.current = null; editingRef.current = null; savingRef.current = false
      listRef.current = []; setList([]); setTool('pen'); setPopover(null); setEditing(null); setLeaving(false); setSaving(false); setFailed(false); setDrawing(false)
      // the dock where it was left last time (another freeze, or another Yogurt window)
      setDockAt(readDock())
      const next = { token: f.token, meetingId: f.meetingId, atMs: f.atMs, width: f.width, height: f.height, scale: f.scale, image }
      frameRef.current = next
      setFrame(old => { old?.image.close(); return next })
      // drawn by the next frame; a timer as well, since a page that is not on screen may not get animation frames
      let told = false
      const ready = () => { if (!told && alive && frameRef.current?.token === f.token) { told = true; window.yogurt.teardown.ready(f.token) } }
      requestAnimationFrame(() => requestAnimationFrame(ready)); setTimeout(ready, 120)
    }
    const off = window.yogurt.teardown.onFrame(() => { void load() })
    void load()
    return () => { alive = false; off() }
  }, [])

  // the frozen screen itself, drawn once per frame
  useLayoutEffect(() => {
    const c = base.current; if (!c || !frame) return
    c.width = frame.image.width; c.height = frame.image.height
    c.getContext('2d')!.drawImage(frame.image, 0, 0)
  }, [frame])

  // the committed annotations, redrawn whenever they change
  useLayoutEffect(() => {
    const c = ink.current; if (!c || !frame) return
    const dpr = window.devicePixelRatio || 1
    for (const el of [c, wet.current!]) if (el.width !== Math.round(frame.width * dpr) || el.height !== Math.round(frame.height * dpr)) { el.width = Math.round(frame.width * dpr); el.height = Math.round(frame.height * dpr) }
    const g = c.getContext('2d')!
    g.clearRect(0, 0, c.width, c.height)
    drawAnnotations(g, list, dpr, editing ?? undefined)
    // a finished mark is on the committed layer now, in this same frame: the wet one can go without a blink
    const w = wet.current!
    if (!stroke.current && !box.current) w.getContext('2d')!.clearRect(0, 0, w.width, w.height)
  }, [list, frame, editing])

  const close = useCallback(() => { const f = frameRef.current; if (f) window.yogurt.teardown.cancel(f.token) }, [])
  /** Text editing ends: a new box left empty was never there; an edit that changed nothing leaves no Undo step */
  const commitText = useCallback(() => {
    const ed = editingRef.current
    if (!ed) return
    editingRef.current = null
    const a = listRef.current.find(x => x.id === ed.id)
    const text = a?.kind === 'text' ? a.text : ''
    if (!text.trim()) {
      listRef.current = listRef.current.filter(x => x.id !== ed.id); setList(listRef.current)
      if (ed.before === null) past.current.pop()
    } else if (ed.before !== null && ed.before === text) past.current.pop()
    bump(n => n + 1)
    setEditing(null)
  }, [])
  /** begins typing in a text box; the step before it is what Undo goes back to */
  const beginText = useCallback((id: string, fresh: boolean) => {
    const a = listRef.current.find(x => x.id === id)
    if (!fresh) change(listRef.current)
    editingRef.current = { id, before: fresh || a?.kind !== 'text' ? null : a.text }
    setEditing(id)
  }, [change])
  const choose = useCallback((id: Tool) => {
    commitText()
    // the active highlighter or rectangle, clicked again: its colour, width or style
    if (HAS_POPOVER.includes(id) && tool === id) { setPopover(p => (p === id ? null : id as 'highlighter' | 'shapes')); return }
    setPopover(null); setTool(id)
  }, [commitText, tool])
  const pickColor = (c: string) => {
    const k = tool === 'highlighter' || tool === 'shapes' ? tool : 'pen'
    setInks(old => ({ ...old, [k]: c }))
    if (tool === 'eraser') setTool('pen')
    const ed = editingRef.current
    if (ed) change(listRef.current.map(a => (a.id === ed.id ? { ...a, color: c } : a)), false)
  }

  const save = useCallback(async () => {
    const f = frameRef.current; if (!f || savingRef.current) return
    commitText()
    savingRef.current = true; setSaving(true); setFailed(false)
    try {
      // offscreen, not canvas.toBlob: toBlob encodes in idle time, which a window not on screen may never get
      const out = new OffscreenCanvas(f.image.width, f.image.height)
      // CPU-backed: a GPU canvas reads back on the window's next frame, a second away while it isn't drawing
      const g = out.getContext('2d', { willReadFrequently: true })!
      g.drawImage(f.image, 0, 0)
      const marks = listRef.current.filter(a => a.kind !== 'text' || a.text.trim())
      drawAnnotations(g, marks, out.width / f.width)
      const blob = await Promise.race([out.convertToBlob({ type: 'image/png' }), new Promise<never>((_, no) => setTimeout(() => no(new Error('encoding timed out')), 15_000))])
      const ok = await window.yogurt.teardown.save(f.token, new Uint8Array(await blob.arrayBuffer()), notesOf(marks), out.width, out.height, stepsOf(marks, out.width / f.width))
      if (!ok) throw new Error('not saved')
    } catch (err) { console.error('TEARDOWN save failed in the overlay', err); if (frameRef.current?.token === f.token) setFailed(true) } finally { savingRef.current = false; setSaving(false) }
  }, [commitText])

  useEffect(() => {
    let timer = 0
    const onKey = (e: KeyboardEvent) => {
      if (!frameRef.current) return
      const mod = e.metaKey || e.ctrlKey, typing = document.activeElement === field.current
      if (e.key === 'Enter' && (mod || !typing)) { e.preventDefault(); void save(); return }
      // while typing, Cmd+Z undoes the typing; elsewhere, the last mark
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (e.key === 'Escape') {
        e.preventDefault()
        if (popover) { setPopover(null); return }
        if (typing) { commitText(); return }
        // marks on the frame: the first Esc warns, the second discards; no dialog to read
        if (listRef.current.length && !leaving) { setLeaving(true); timer = window.setTimeout(() => setLeaving(false), 2000); return }
        close(); return
      }
      if (typing || mod || e.altKey) return
      const k = e.key.toLowerCase(), n = TOOLS.findIndex((x, i) => x.key === k || String(i + 1) === k)
      if (n < 0) return
      e.preventDefault(); setPopover(null); setTool(TOOLS[n].id)
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(timer) }
  }, [save, undo, redo, close, commitText, leaving, popover])

  const at = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }): Point =>
    ({ x: e.clientX, y: e.clientY, p: e.pointerType === 'mouse' ? 0 : e.pressure ?? 0 })
  const wetContext = () => { const c = wet.current!, g = c.getContext('2d')!; return { c, g, dpr: window.devicePixelRatio || 1 } }
  const wetSegment = (a: Point, b: Point) => {
    const { g, dpr } = wetContext()
    g.strokeStyle = color; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = strokeWidth(PEN_WIDTH, b.p) * dpr
    g.beginPath(); g.moveTo(a.x * dpr, a.y * dpr); g.lineTo(b.x * dpr, b.y * dpr); g.stroke()
  }
  /** the highlighter is redrawn whole on each move, so the live stroke never darkens where it crosses itself either */
  const wetHighlight = (points: Point[]) => {
    const { c, g, dpr } = wetContext()
    g.clearRect(0, 0, c.width, c.height)
    drawHighlight(g, { color, width: hlWidth, alpha: HIGHLIGHT_ALPHA, points }, dpr)
  }
  const wetShape = (b: { shape: DragShape; from: Point; to: Point }) => {
    const { c, g, dpr } = wetContext()
    g.clearRect(0, 0, c.width, c.height)
    drawShape(g, { shape: b.shape, x1: b.from.x, y1: b.from.y, x2: b.to.x, y2: b.to.y, color, fill }, dpr)
  }
  /** where a drag ends; Shift: 45° lines and arrows, square boxes and circles */
  const endOf = (b: { shape: DragShape; from: Point }, e: { shiftKey: boolean; clientX: number; clientY: number }): Point => {
    const p = at(e)
    return e.shiftKey ? { ...constrain(b.shape, b.from, p), p: 0 } : p
  }
  /** a click, or a sliver, is not a shape */
  const bigEnough = (b: { shape: DragShape; from: Point; to: Point }) => (b.shape === 'line' || b.shape === 'arrow')
    ? Math.hypot(b.to.x - b.from.x, b.to.y - b.from.y) >= 6 : Math.abs(b.to.x - b.from.x) >= 4 && Math.abs(b.to.y - b.from.y) >= 4
  const erase = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const kept = listRef.current.filter(a => !eraserHits(a, from, to, measure))
    if (kept.length === listRef.current.length) return
    // one drag is one Undo step, however many marks it removes
    const s = sweep.current
    change(kept, !s || !s.recorded); if (s) s.recorded = true
  }

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!frame || e.button !== 0 || savingRef.current) return
    // no mouse default: it would move focus to the page and take it from a text box made by this very press
    e.preventDefault()
    // a click away from an open popover only closes it
    if (popover) { setPopover(null); return }
    if (editingRef.current) { commitText(); if (tool === 'text') return }
    setLeaving(false)
    const p = at(e)
    if (tool === 'pen' || tool === 'highlighter') {
      e.currentTarget.setPointerCapture(e.pointerId)
      stroke.current = { id: e.pointerId, tool, points: [p] }; setDrawing(true)
      if (tool === 'highlighter') wetHighlight([p])
      else {
        const { g, dpr } = wetContext()
        g.fillStyle = color; g.beginPath(); g.arc(p.x * dpr, p.y * dpr, strokeWidth(PEN_WIDTH, p.p) * dpr / 2, 0, Math.PI * 2); g.fill()
      }
    } else if (tool === 'shapes' && shape === 'step') {
      // a step goes down on the press; its number is its place among the steps
      change([...listRef.current, { id: newId(), kind: 'step', x: p.x, y: p.y, color }])
    } else if (tool === 'shapes') {
      e.currentTarget.setPointerCapture(e.pointerId)
      box.current = { id: e.pointerId, shape: shape as DragShape, from: p, to: p }; setDrawing(true)
    } else if (tool === 'eraser') {
      e.currentTarget.setPointerCapture(e.pointerId)
      sweep.current = { id: e.pointerId, last: p, recorded: false }; setDrawing(true)
      erase(p, p)
    } else {
      // on an existing text box: edit it; on the frame: a new one
      const hit = [...listRef.current].reverse().find(a => a.kind === 'text' && eraserHits(a, p, p, measure))
      if (hit) { beginText(hit.id, false); return }
      const a: Annotation = { id: newId(), kind: 'text', x: p.x, y: p.y, text: '', color: inks.pen }
      change([...listRef.current, a]); beginText(a.id, true)
    }
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = stroke.current
    if (s && s.id === e.pointerId) {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? []
      let added = false
      for (const ev of events.length ? events : [e.nativeEvent]) {
        const p = at(ev), last = s.points[s.points.length - 1]
        if (Math.hypot(p.x - last.x, p.y - last.y) < 0.5) continue
        if (s.tool === 'pen') wetSegment(last, p)
        s.points.push(p); added = true
      }
      if (added && s.tool === 'highlighter') wetHighlight(s.points)
      return
    }
    const b = box.current
    if (b && b.id === e.pointerId) { b.to = endOf(b, e); wetShape(b); return }
    const w = sweep.current
    if (w && w.id === e.pointerId) { const p = at(e); erase(w.last, p); w.last = p }
  }
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = stroke.current
    if (s && s.id === e.pointerId) {
      stroke.current = null; setDrawing(false)
      // the committed layer draws it in the same frame and clears the wet one (the layout effect above)
      change([...listRef.current, s.tool === 'highlighter'
        ? { id: newId(), kind: 'stroke', tool: 'highlighter', alpha: HIGHLIGHT_ALPHA, color, width: hlWidth, points: s.points }
        : { id: newId(), kind: 'stroke', color, width: PEN_WIDTH, points: s.points }])
    }
    const b = box.current
    if (b && b.id === e.pointerId) {
      box.current = null; setDrawing(false)
      b.to = endOf(b, e)
      if (bigEnough(b)) change([...listRef.current, { id: newId(), kind: 'shape', shape: b.shape, x1: b.from.x, y1: b.from.y, x2: b.to.x, y2: b.to.y, color, fill }])
      else { const { c, g } = wetContext(); g.clearRect(0, 0, c.width, c.height) }
    }
    if (sweep.current?.id === e.pointerId) { sweep.current = null; setDrawing(false) }
  }

  // ---- the dock moves: drag its grip; a click on the grip puts it back (Vakil Note's dock) ----
  const placeDock = (left: number, top: number) => {
    const a = area.current?.getBoundingClientRect(), d = dock.current
    if (!a || !d) return
    const fit = (offset: number, room: number) => Math.min(1, Math.max(0, offset / Math.max(1, room)))
    const next = { x: fit(left - a.left, a.width - d.offsetWidth), y: fit(top - a.top, a.height - d.offsetHeight) }
    setDockAt(next); return next
  }
  const gripDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0 || grip.current) return
    e.preventDefault(); e.stopPropagation()
    const r = dock.current!.getBoundingClientRect()
    grip.current = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const gripMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = grip.current
    if (g?.id !== e.pointerId) return
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return
    g.moved = true
    placeDock(e.clientX - g.dx, e.clientY - g.dy)
  }
  const gripUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = grip.current
    if (g?.id !== e.pointerId) return
    grip.current = null
    if (g.moved) setDockAt(d => { writeDock(d); return d })
    else if (e.type === 'pointerup') { setDockAt(null); writeDock(null) }
  }
  const gripKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const r = dock.current!.getBoundingClientRect(), step = e.shiftKey ? 48 : 12
    const deltas: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (e.key === 'Home') { setDockAt(null); writeDock(null) }
    else if (deltas[e.key]) writeDock(placeDock(r.left + deltas[e.key][0], r.top + deltas[e.key][1]) ?? null)
    else return
    e.preventDefault(); e.stopPropagation()
  }

  useEffect(() => { if (editing) field.current?.focus() }, [editing])
  const edited = editing ? list.find(a => a.id === editing) : undefined
  const editedText = edited?.kind === 'text' ? edited : undefined
  const setText = (text: string) => change(listRef.current.map(a => (a.id === editing && a.kind === 'text' ? { ...a, text } : a)), false)
  const lines = editedText ? editedText.text.split('\n') : []
  const names: Record<Tool, string> = { pen: t('Pen'), highlighter: t('Highlighter'), text: t('Type'), eraser: t('Eraser'), shapes: t('Shapes') }
  const shapeNames: Record<Shape, string> = { line: t('Line'), arrow: t('Arrow'), rect: t('Rectangle'), ellipse: t('Ellipse'), step: t('Step') }
  const swatches = (onPick: (c: string) => void) => INK_COLORS.map(c => (
    <button key={c} type="button" className="td-swatch" aria-pressed={color === c} aria-label={c} style={{ '--swatch': c } as CSSProperties} onClick={() => onPick(c)} />
  ))

  if (!frame) return null
  return (
    <div className="td-root" data-tool={tool} data-testid="teardown" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ width: frame.width, height: frame.height }}>
      <canvas ref={base} className="td-frame" data-testid="teardown-frame" data-width={frame.image.width} data-height={frame.image.height} />
      <canvas ref={ink} className="td-layer" />
      <canvas ref={wet} className="td-layer" />
      {editedText && <textarea ref={field} className="td-text" data-dark={editedText.color === '#000000' || undefined} value={editedText.text} spellCheck={false}
        rows={Math.max(1, lines.length)} cols={Math.max(6, ...lines.map(l => l.length + 1))}
        style={{ left: editedText.x - 6, top: editedText.y - 6, color: editedText.color, fontSize: TEXT_SIZE, lineHeight: `${Math.round(TEXT_SIZE * 1.3)}px` }}
        onPointerDown={e => e.stopPropagation()} onChange={e => setText(e.target.value)} onBlur={commitText} aria-label={t('Text on the capture')} />}
      <div ref={area} className="td-dock-area">
        <div ref={dock} className="td-dock" role="toolbar" aria-label={t('Annotation tools')} data-testid="teardown-dock" data-quiet={drawing || undefined} data-placed={dockAt ? '' : undefined}
          style={dockAt ? { '--dock-x': `${dockAt.x * 100}%`, '--dock-y': `${dockAt.y * 100}%` } as CSSProperties : undefined}
          onPointerDown={e => e.stopPropagation()}
          // the dock never takes focus from a click: a colour picked while typing goes to the text, and typing carries on
          onMouseDown={e => e.preventDefault()}>
          <button type="button" className="td-grip" aria-label={t('Move the tools. Drag, or use the arrow keys; click or Home puts them back.')} title={t('Drag to move · click to put back')}
            onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp} onKeyDown={gripKey}><Icon name="grip" /></button>
          {TOOLS.map(({ id, key }, i) => (
            <button key={id} type="button" className="td-tool" data-tool-btn={id} aria-pressed={tool === id} aria-label={names[id]}
              title={`${names[id]} (${key.toUpperCase()}, ${i + 1})${HAS_POPOVER.includes(id) ? ` · ${t('click again for options')}` : ''}`}
              style={{ '--ink': id === 'highlighter' ? inks.highlighter : id === 'shapes' ? inks.shapes : inks.pen } as CSSProperties}
              data-shape={id === 'shapes' ? shape : undefined}
              aria-haspopup={HAS_POPOVER.includes(id) ? 'dialog' : undefined} aria-expanded={HAS_POPOVER.includes(id) ? popover === id : undefined}
              onClick={() => choose(id)}>{id === 'shapes' ? <ShapeIcon shape={shape} /> : <Icon name={id} />}{(id === 'pen' || id === 'highlighter') && <Ink />}</button>
          ))}
          {popover && <div className="td-popover" role="dialog" aria-label={names[popover]} data-testid="teardown-popover">
            {popover === 'shapes' ? <>
              {SHAPES.map(sh => (
                // choosing a shape closes the popover; the tool stays
                <button key={sh} type="button" className="td-option" aria-pressed={shape === sh} style={{ '--ink': inks.shapes } as CSSProperties}
                  onClick={() => { chooseShape({ shape: sh, fill }); setPopover(null) }}><ShapeIcon shape={sh} />{shapeNames[sh]}</button>
              ))}
              {filled(shape) && <><span className="td-sep" />{(['tint', 'outline'] as const).map(st => (
                <button key={st} type="button" className="td-option" aria-pressed={fill === st} onClick={() => chooseShape({ shape, fill: st })}>
                  <span className="td-option-rect" data-style={st} style={{ '--ink': inks.shapes } as CSSProperties} />{st === 'tint' ? t('Tinted') : t('Outline')}
                </button>
              ))}</>}
            </> : HIGHLIGHT_WIDTHS.map(w => (
              <button key={w} type="button" className="td-option td-width" aria-pressed={hlWidth === w} aria-label={w === 12 ? t('Thin') : w === 24 ? t('Medium') : t('Wide')} onClick={() => setHlWidth(w)}>
                <span style={{ height: Math.max(3, w / 3), background: inks.highlighter }} />
              </button>
            ))}
            <span className="td-sep" />
            {swatches(c => { pickColor(c); setPopover(null) })}
          </div>}
          <span className="td-sep" />
          {swatches(pickColor)}
          <span className="td-sep" />
          <button type="button" className="td-tool" disabled={!past.current.length} aria-label={t('Undo')} title={t('Undo')} onClick={undo}><Icon name="undo" /></button>
          <button type="button" className="td-tool" disabled={!future.current.length} aria-label={t('Redo')} title={t('Redo')} onClick={redo}><Icon name="redo" /></button>
          <span className="td-sep" />
          {leaving ? <span className="td-note" role="status">{t('Esc again to discard')}</span>
            : failed ? <span className="td-note" role="alert">{t("Couldn't save. Try again.")}</span>
              : <button type="button" className="td-btn" onClick={close}>{t('Cancel')}<kbd>esc</kbd></button>}
          <button type="button" className="td-btn td-primary" disabled={saving} onClick={() => { void save() }}>{t('Save to transcript')}<kbd>↵</kbd></button>
        </div>
      </div>
    </div>
  )
}
