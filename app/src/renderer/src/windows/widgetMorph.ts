import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { QUIET_HEIGHT, QUIET_WIDTH, WidgetIntent, widgetContains, widgetSizedPill, type WidgetLayout, type WidgetSurface } from '../../../shared/widgetMorph'

/** What a press on the recorder tells the window: held (no click-through, no hover changes) and let go. */
export type WidgetPresses = { press(): void; release(dragged: boolean): void; pointer(x: number, y: number): void }

/**
 * The minimised capsule: a fixed size at the pill's place in the window, reported to the app so hit testing and
 * dragging follow what is drawn. It never opens; a press only holds the window's pointer while it lasts.
 */
export function useQuietPill(card: React.RefObject<HTMLDivElement | null>, layout: WidgetLayout): WidgetPresses {
  const held = useRef(false)
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const box = widgetSizedPill(layout, QUIET_WIDTH, QUIET_HEIGHT)
    Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, visibility: 'visible' })
    if (!held.current && (box.width !== layout.pill.width || box.height !== layout.pill.height)) window.yogurt.widget.size(box.width, box.height)
    window.yogurt.widget.surface({ ...box, radius: box.width / 2 })
  }, [layout])
  return {
    press: () => { held.current = true; window.yogurt.widget.pressed(true) },
    release: () => { if (!held.current) return; held.current = false; window.yogurt.widget.pressed(false) },
    pointer: () => {},
  }
}

export function useWidgetLayout() {
  const [layout, setLayout] = useState<WidgetLayout | null>(null)
  useEffect(() => {
    let initial = true
    const off = window.yogurt.widget.onLayout(next => { initial = false; setLayout(next) })
    void window.yogurt.widget.layout().then(next => { if (initial) setLayout(next) })
    return () => { initial = false; off() }
  }, [])
  return layout
}

/** The notch: it opens on hover to show the mic control beside the camera housing. */
export function useWidgetMorph(card: React.RefObject<HTMLDivElement | null>, layout: WidgetLayout, warning: boolean, time: string, muted: boolean) {
  const intent = useRef(new WidgetIntent()).current
  const [open, setOpen] = useState(false)
  const pointer = useRef({ x: -1, y: -1 })
  const keyboardFocus = useRef(false)
  const surface = useRef<WidgetSurface | null>(null)
  const wake = useRef(() => {})

  const publishSurface = () => {
    const el = card.current
    if (!el) return
    const { x, y, width, height } = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    surface.current = { x, y, width, height, radius: parseFloat(style.borderBottomLeftRadius), notch: true }
    window.yogurt.widget.surface(surface.current)
  }

  useEffect(() => {
    const offPointer = window.yogurt.widget.onPointer(p => { pointer.current = p; wake.current() })
    const offReset = window.yogurt.widget.onReset(() => {
      keyboardFocus.current = false
      intent.open = false; intent.over = false; intent.pressed = false; intent.due = null
      setOpen(false); wake.current()
    })
    return () => { offPointer(); offReset() }
  }, [])
  useLayoutEffect(() => {
    const was = intent.warning
    intent.warning = warning
    if (was && !warning && !intent.over) intent.leave(performance.now())
    wake.current()
  }, [warning])

  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const root = el.parentElement!
    const ears = root.querySelector<HTMLElement>('.notch-ears')!
    const measure = () => {
      // Transforms leave the compact row measurable, including a clock that gains a digit while open.
      const width = ears.getBoundingClientRect().width
      root.style.setProperty('--compact-width', width + 'px')
      root.style.setProperty('--compact-sx', String(width / layout.open.width))
      publishSurface(); wake.current()
    }
    measure()
    // Clock digits and localized status can change width with the pointer at rest.
    const observer = new ResizeObserver(measure)
    observer.observe(ears); observer.observe(el)
    return () => observer.disconnect()
  }, [layout, open, warning, muted, time.length])

  useEffect(() => {
    let frame = 0, lastPoint = { x: -1, y: -1 }
    const tick = (now: number) => {
      frame = 0
      if (surface.current) {
        publishSurface()
        const p = pointer.current, inside = keyboardFocus.current || widgetContains(surface.current, p.x, p.y)
        if (inside !== intent.over) inside ? intent.enter(now) : intent.leave(now)
        else if (inside && (p.x !== lastPoint.x || p.y !== lastPoint.y)) intent.move(now)
        lastPoint = p
        const next = intent.tick(now)
        if (next !== null) setOpen(next)
      }
      if (intent.due || card.current?.getAnimations().some(animation => animation.playState === 'running')) frame = requestAnimationFrame(tick)
    }
    wake.current = () => { if (!frame) frame = requestAnimationFrame(tick) }
    wake.current()
    return () => { wake.current = () => {}; cancelAnimationFrame(frame) }
  }, [])
  return {
    open,
    focus: (focused: boolean) => { keyboardFocus.current = focused; wake.current() },
    pointer: (x: number, y: number) => {
      pointer.current = { x, y }
      wake.current()
      if (surface.current) publishSurface()
    },
    press: () => { intent.press(); window.yogurt.widget.pressed(true); wake.current() },
    release: (dragged: boolean) => {
      if (!intent.pressed) return
      intent.release(performance.now(), dragged)
      window.yogurt.widget.pressed(false)
      wake.current()
    },
  }
}
