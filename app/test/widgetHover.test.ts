import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { Widget } from '../src/renderer/src/windows/Widget'
import type { WidgetView } from '../src/shared/types'
import { widgetLayout } from '../src/shared/widgetMorph'

vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})
vi.mock('../src/renderer/src/windows/widgetMorph', () => ({
  useWidgetLayout: () => widgetLayout({ x: 500, y: 100, width: 36, height: 96 }, { x: 0, y: 0, width: 1200, height: 900 }),
  useQuietPill: () => ({ press() {}, release() {}, pointer() {} }),
  useWidgetMorph: () => ({ open: false }),
}))
afterEach(() => vi.unstubAllGlobals())

function render(view: Partial<WidgetView>) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.mocked(useState).mockReturnValueOnce([{ kind: 'recording', meetingId: 'example', title: 'Sketch review', micState: 'on', ...view }, vi.fn()])
  return renderToStaticMarkup(createElement(Widget))
}

it.each([{}, { transcriptionDeferred: true }, { transcriptionManual: true }])('is three controls and nothing to read, whatever the transcription (%o)', flags => {
  const html = render(flags)
  // the voice level (which opens the meeting), Stop, then the screen freeze, top to bottom
  expect(html.match(/class="quiet-control/g)).toHaveLength(3)
  expect(html.indexOf('data-testid="widget-open"')).toBeLessThan(html.indexOf('data-testid="widget-stop"'))
  expect(html.indexOf('data-testid="widget-stop"')).toBeLessThan(html.indexOf('data-testid="widget-shot"'))
  expect(html).toContain('data-testid="widget-wave"')
  for (const gone of ['widget-preview', 'widget-time', 'role="log"', 'role="timer"', 'widget-mic-control']) expect(html).not.toContain(gone)
  // the title is only in labels and tooltips, never shown as text
  expect(html.replace(/<[^>]*>/g, '')).not.toContain('Sketch review')
  expect(html).toContain('aria-label="Stop recording" title="Stop recording"')
  expect(html).toContain('title="Open Sketch review"')
  expect(html).toMatch(/data-testid="widget-shot" aria-label="Freeze the screen to mark it up \([^)]+3\)" title="Freeze the screen to mark it up \([^)]+3\)"/)
})

it('shows a muted mic in the level\'s place, and says so', () => {
  const html = render({ micState: 'off' })
  expect(html).toContain('data-state="muted"')
  expect(html).toContain('data-testid="widget-mic-off"')
  expect(html).not.toContain('data-testid="widget-wave"')
  expect(html).toMatch(/aria-label="Recording Sketch review\. Mic off in [^"]+\. Open Sketch review"/)
})

it('puts a warning in the level\'s tooltip and status instead of opening a card', () => {
  const html = render({ transcriptionDeferred: true, micState: 'still-off' })
  expect(html).toContain('data-state="warning"')
  expect(html).toContain('data-testid="widget-warning"')
  expect(html).toContain('title="Mic is still off. Try again."')
  expect(html).toMatch(/role="status">Mic is still off\. Try again\.</)
  expect(html).not.toContain('widget-preview')
})

it('keeps the screen freeze off once the recording is no longer live', () => {
  // the pill only shows while recording, but its button guards the freeze on its own too
  expect(render({ micState: 'on' })).not.toMatch(/data-testid="widget-shot"[^>]*disabled/)
})

it('takes the Sundial surface and muted inks in light and dark, and moves nothing but the level', () => {
  const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
  const pill = css.match(/\.quiet-pill\s*\{([^}]+)\}/)![1]
  expect(pill).toMatch(/background:var\(--float\)/)
  expect(pill).toMatch(/border:1px solid var\(--line\)/)
  expect(pill).toMatch(/color:var\(--muted\)/)
  expect(pill).toMatch(/border-radius:9999px/)
  expect(pill).not.toMatch(/transition|animation/)
  expect(css.match(/\.quiet-level\s*\{([^}]+)\}/)![1]).toMatch(/color:var\(--accent\)/)
  // the only other motion, the buttons' hover colour, is off with reduced motion
  for (const rule of css.matchAll(/^[^@\n]*quiet[^{\n]*\{[^}]*transition[^}]*\}/gm)) expect(rule.index).toBeGreaterThan(css.indexOf('@media (prefers-reduced-motion:no-preference) {\n  button.quiet-control') - 1)
})

it.each([{ micState: 'on' }, { micState: 'off' }, { micState: 'unconfirmed' }, { note: { code: 'no-system-audio', text: 'No call audio', passed: false } }, { paused: true }, { transcriptionDeferred: true }] as Partial<WidgetView>[])('stays a vertical stack with no row of controls and no upright bars (%o)', view => {
  const html = render(view)
  // none of the old pill and its card, whose header was a horizontal row of icons
  for (const gone of ['widget-morph', 'widget-readout', 'widget-pill', 'widget-details', 'widget-preview']) expect(html).not.toContain(gone)
  // the level's lines run across the capsule, stacked down it, and grow in width
  expect([...html.matchAll(/<line /g)]).toHaveLength(html.includes('widget-wave') ? 5 : 0)
  for (const line of html.matchAll(/<line [^>]*>/g)) {
    expect(line[0]).toMatch(/y1="([\d.]+)"[^>]*y2="\1"|y2="([\d.]+)"[^>]*y1="\2"/)
    expect(line[0]).toContain('scaleX(')
    expect(line[0]).not.toContain('scaleY(')
  }
  if (html.includes('widget-wave')) expect(html).toMatch(/data-testid="widget-wave" data-axis="down"/)
})

it('lays the capsule out as a column in its stylesheet, with no rules left for the old pill', () => {
  const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
  expect(css.match(/\.quiet-pill\s*\{([^}]+)\}/)![1]).toMatch(/display:flex;flex-direction:column/)
  expect(css).not.toContain('widget-morph')
  expect(css).not.toMatch(/quiet[^{]*\{[^}]*flex-direction:row/)
})
