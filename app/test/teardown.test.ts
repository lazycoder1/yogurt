import { describe, expect, it } from 'vitest'
import { captureIdOf, captureUrl, constrain, eraserHits, HIGHLIGHT_WIDTH, notesOf, rectFrom, stepNumbers, stepsOf, strokeWidth, textBox, type Annotation } from '../src/shared/teardown'

const measure = (line: string) => line.length * 10
const line: Annotation = { id: 's', kind: 'stroke', color: '#FF3B30', width: 4, points: [{ x: 0, y: 0, p: 0 }, { x: 100, y: 0, p: 0 }] }
const label: Annotation = { id: 't', kind: 'text', x: 200, y: 200, text: 'look here', color: '#FFFFFF' }

describe('teardown', () => {
  it('draws a mouse stroke at an even width', () => {
    expect(strokeWidth(4, 0)).toBeCloseTo(4)
    expect(strokeWidth(4, 1)).toBeCloseTo(6.4)
  })
  it('erases a whole stroke when the sweep touches or crosses its line', () => {
    expect(eraserHits(line, { x: 50, y: 5 }, { x: 50, y: 5 }, measure)).toBe(true)
    expect(eraserHits(line, { x: 50, y: -40 }, { x: 50, y: 40 }, measure)).toBe(true)
    expect(eraserHits(line, { x: 50, y: 40 }, { x: 60, y: 40 }, measure)).toBe(false)
  })
  it('erases a dot and a text box', () => {
    const dot: Annotation = { ...line, points: [{ x: 10, y: 10, p: 0 }] }
    expect(eraserHits(dot, { x: 12, y: 12 }, { x: 12, y: 12 }, measure)).toBe(true)
    expect(eraserHits(label, { x: 230, y: 210 }, { x: 230, y: 210 }, measure)).toBe(true)
    expect(eraserHits(label, { x: 20, y: 20 }, { x: 30, y: 20 }, measure)).toBe(false)
  })
  it('sizes a text box by its longest line', () => {
    const b = textBox({ id: 'm', kind: 'text', x: 0, y: 0, text: 'ab\nabcd', color: '#FFFFFF' }, measure)
    expect(b.lines).toHaveLength(2)
    expect(b.width).toBe(40 + 12)
  })
  it('reads typed notes top to bottom and leaves out empty ones', () => {
    const list: Annotation[] = [{ ...label, id: 'b', y: 300, text: 'second' }, line, { ...label, id: 'a', y: 100, text: ' first ' }, { ...label, id: 'c', text: '  ' }]
    expect(notesOf(list)).toEqual(['first', 'second'])
  })
  it('names a saved capture by a URL that comes back to its id, and nothing else', () => {
    expect(captureIdOf(captureUrl(5))).toBe(5)
    expect(captureIdOf(captureUrl(123456))).toBe(123456)
    expect(captureIdOf('yogurt-capture://5/')).toBeNull()
    expect(captureIdOf('yogurt-capture://capture/../etc/passwd')).toBeNull()
    expect(captureIdOf('yogurt-capture://capture/5/x')).toBeNull()
    expect(captureIdOf('yogurt-audio://capture/5')).toBeNull()
    expect(captureIdOf('not a url')).toBeNull()
  })
  const shape = (sh: 'line' | 'arrow' | 'rect' | 'ellipse', fill: 'tint' | 'outline' = 'tint'): Annotation =>
    ({ id: sh, kind: 'shape', shape: sh, x1: 100, y1: 100, x2: 300, y2: 200, color: '#FF3B30', fill })
  const at = (a: Annotation, x: number, y: number) => eraserHits(a, { x, y }, { x, y }, measure)
  it('erases a tinted rectangle from anywhere on it, an outlined one only at its edge', () => {
    const tint = shape('rect'), outline = shape('rect', 'outline')
    expect(at(tint, 200, 150)).toBe(true)
    expect(at(outline, 200, 150)).toBe(false)
    for (const r of [tint, outline]) {
      expect(at(r, 105, 150)).toBe(true)
      expect(at(r, 200, 92)).toBe(true)
      expect(eraserHits(r, { x: 40, y: 40 }, { x: 60, y: 40 }, measure)).toBe(false)
    }
    // a fast sweep straight across, with neither end near: crosses two edges
    expect(eraserHits(outline, { x: 50, y: 150 }, { x: 350, y: 150 }, measure)).toBe(true)
    expect(eraserHits(outline, { x: 160, y: 140 }, { x: 240, y: 160 }, measure)).toBe(false)
  })
  it('erases an ellipse inside when tinted, at its curve either way, and not at the corners of its box', () => {
    const tint = shape('ellipse'), outline = shape('ellipse', 'outline')
    expect(at(tint, 200, 150)).toBe(true)
    expect(at(outline, 200, 150)).toBe(false)
    // the left end of the curve, and the top
    for (const e of [tint, outline]) { expect(at(e, 102, 150)).toBe(true); expect(at(e, 200, 97)).toBe(true) }
    // the box's corner is outside the ellipse
    expect(at(tint, 104, 104)).toBe(false)
  })
  it('erases a line or an arrow near its segment only', () => {
    for (const l of [shape('line'), shape('arrow')]) {
      expect(at(l, 200, 150)).toBe(true)
      expect(at(l, 300, 200)).toBe(true)
      expect(at(l, 200, 190)).toBe(false)
      expect(eraserHits(l, { x: 150, y: 200 }, { x: 250, y: 100 }, measure)).toBe(true)
    }
  })
  it('erases a step from its disc', () => {
    const st: Annotation = { id: 's1', kind: 'step', x: 50, y: 50, color: '#007AFF' }
    expect(at(st, 58, 58)).toBe(true)
    expect(at(st, 90, 50)).toBe(false)
  })
  it('numbers steps in the order they went down, with no gaps once one goes', () => {
    const step = (id: string, x: number): Annotation => ({ id, kind: 'step', x, y: 10, color: '#007AFF' })
    const list = [step('a', 10), line, step('b', 20), step('c', 30)]
    expect([...stepNumbers(list)]).toEqual([['a', 1], ['b', 2], ['c', 3]])
    const after = list.filter(x => x.id !== 'b')
    expect([...stepNumbers(after)]).toEqual([['a', 1], ['c', 2]])
    // saved in the image's pixels (here 2x)
    expect(stepsOf(after, 2)).toEqual([{ n: 1, x: 20, y: 20 }, { n: 2, x: 60, y: 20 }])
  })
  it('snaps lines to 45° and boxes to squares with Shift', () => {
    const p = constrain('line', { x: 0, y: 0 }, { x: 100, y: 10 })
    expect(p.y).toBeCloseTo(0); expect(p.x).toBeCloseTo(Math.hypot(100, 10))
    const d = constrain('arrow', { x: 0, y: 0 }, { x: 100, y: 90 })
    expect(d.x).toBeCloseTo(d.y)
    expect(constrain('rect', { x: 10, y: 10 }, { x: 60, y: -20 })).toEqual({ x: 60, y: -40 })
  })
  it('makes the same rectangle whichever way it is dragged', () => {
    expect(rectFrom({ x: 300, y: 200 }, { x: 100, y: 120 })).toEqual({ x: 100, y: 120, width: 200, height: 80 })
  })
  it('erases a highlighter stroke across its whole width', () => {
    const hl: Annotation = { id: 'h', kind: 'stroke', tool: 'highlighter', alpha: 0.35, color: '#FFCC00', width: HIGHLIGHT_WIDTH, points: [{ x: 0, y: 100, p: 0 }, { x: 200, y: 100, p: 0 }] }
    // the edge of the band is 12 points from its centre line
    expect(eraserHits(hl, { x: 100, y: 100 + HIGHLIGHT_WIDTH / 2 }, { x: 100, y: 100 + HIGHLIGHT_WIDTH / 2 }, measure)).toBe(true)
    expect(eraserHits(hl, { x: 100, y: 100 - HIGHLIGHT_WIDTH / 2 - 5 }, { x: 100, y: 100 - HIGHLIGHT_WIDTH / 2 - 5 }, measure)).toBe(true)
    expect(eraserHits(hl, { x: 100, y: 160 }, { x: 120, y: 160 }, measure)).toBe(false)
  })
})
