import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PILL_ROW_HEIGHT, PILL_SHOT_SIZE, PILL_WIDTH, WidgetIntent, WidgetRow, widgetColumnHeight, widgetExpanded, widgetHovered, widgetSizedPill, type WidgetLayout, type WidgetRect, type WidgetSurface } from '../../../shared/widgetMorph'

/** The resting column's height: its stacked items (never the hidden timer) and the screenshot button. */
export function widgetPillHeight(readout: HTMLElement) {
  return widgetColumnHeight([...readout.children].filter(child => !child.matches('.widget-time')).map(child => child.getBoundingClientRect().height))
}

/** Measure the one-row content (the open mic-only row), never an interpolated timer or the stretched open row. */
export function widgetPillWidth(readout: HTMLElement, withMic = false) {
  const items = [...readout.children].filter(child => !child.matches('.widget-time,.widget-mic-status'))
  // The meter is SVG, so offsetWidth is unavailable; the logo wrapper stays unscaled.
  const width = 28 + items.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) + 12 * (items.length - 1)
  if (withMic) {
    const clock = readout.querySelector<HTMLElement>('.widget-time')!
    // The open row adds 4px on the left, a 12px clock gap, 32px for the mic and the screenshot button beside it.
    return width + 48 + PILL_SHOT_SIZE + 4 + parseFloat(getComputedStyle(clock).maxWidth)
  }
  const badge = readout.querySelector<HTMLElement>('.widget-mic-off')
  return width + (badge ? 25 + badge.getBoundingClientRect().width : 0)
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

export function useWidgetMorph(card: React.RefObject<HTMLDivElement | null>, layout: WidgetLayout, warning: boolean, time: string, muted: boolean, micOnly = false) {
  const intent = useRef(new WidgetIntent()).current
  const [open, setOpen] = useState(false)
  const pointer = useRef({ x: -1, y: -1 })
  const keyboardFocus = useRef(false)
  const surface = useRef<WidgetSurface | null>(null)
  const collapsed = useRef<{ width: number; height: number } | null>(null)
  /** the resting column's screenshot button, in window coordinates: hovering it doesn't open the card */
  const shot = useRef<WidgetRect | null>(null)
  const column = useRef(new WidgetRow()).current
  const wake = useRef(() => {})

  const publishSurface = () => {
    const el = card.current
    if (!el) return
    const { x, y, width, height } = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    surface.current = layout.notch
      ? { x, y, width, height, radius: parseFloat(style.borderBottomLeftRadius), notch: true }
      : { x, y, width, height, radius: parseFloat(style.borderTopLeftRadius) }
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
    if (layout.notch) {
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
    }
    const readout = el.querySelector<HTMLElement>('.widget-readout')!
    // Measure the mounted column, including its badge, before the same React commit paints.
    const fit = () => {
      // resting: a narrow column; open with only the mic: one row, as wide as its clock and buttons
      const row = open && micOnly
      const measured = row ? { width: widgetPillWidth(readout, true), height: PILL_ROW_HEIGHT } : { width: PILL_WIDTH, height: widgetPillHeight(readout) }
      const expanded = widgetExpanded(layout, warning)
      const box = open && !micOnly ? expanded : widgetSizedPill(layout, measured.width, measured.height)
      // Native drag coordinates already moved; do not ease their compensation.
      if (intent.pressed) el.dataset.ready = 'false'
      el.style.setProperty('--preview-width', `${expanded.width - 2}px`)
      el.style.setProperty('--preview-height', `${expanded.height - 54}px`)
      Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, visibility: 'visible' })
      if (!open) {
        column.fitted(measured.height)
        collapsed.current = { width: box.width, height: box.height }
        if (!intent.pressed && (box.width !== layout.pill.width || box.height !== layout.pill.height)) window.yogurt.widget.size(box.width, box.height)
        const button = el.querySelector('.widget-shot')?.getBoundingClientRect()
        shot.current = button ? { x: button.x, y: button.y, width: button.width, height: button.height } : null
      } else shot.current = null
      publishSurface()
      // Flush the first fitted box before enabling transitions.
      el.dataset.ready = 'true'
      wake.current()
    }
    fit()
    if (open) return
    // Watch intrinsic children; the column itself stretches with the card.
    const watcher = new ResizeObserver(() => { if (column.moved(widgetPillHeight(readout))) fit() })
    for (const child of readout.children) if (!child.matches('.widget-time')) watcher.observe(child)
    const additions = new MutationObserver(() => {
      for (const child of readout.children) if (!child.matches('.widget-time')) watcher.observe(child)
      if (column.moved(widgetPillHeight(readout))) fit()
    })
    additions.observe(readout, { childList: true })
    return () => { watcher.disconnect(); additions.disconnect() }

  }, [layout, open, warning, muted, time.length, micOnly])

  useEffect(() => {
    let frame = 0, lastPoint = { x: -1, y: -1 }
    const tick = (now: number) => {
      frame = 0
      if (surface.current) {
        publishSurface()
        const p = pointer.current, inside = keyboardFocus.current || widgetHovered(surface.current, p.x, p.y, !intent.open && shot.current ? [shot.current] : [])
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
      if (!intent.open && collapsed.current) window.yogurt.widget.size(collapsed.current.width, collapsed.current.height)
      wake.current()
    },
  }
}
