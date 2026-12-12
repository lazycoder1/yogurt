import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { MARK, MARK_FIT, WORD } from '../src/shared/logo'
import { Logo, Wordmark } from '../src/renderer/src/components/Logo'

const svg = (name: string) => readFileSync(join(import.meta.dirname, '../build', name), 'utf8')
const paths = (text: string) => [...text.matchAll(/ d="([^"]+)"/g)].map(m => m[1])

it('uses the approved Splice mark and Teardown lettering in the renderer and packaging', () => {
  const hash = (path: string) => createHash('sha256').update(path).digest('hex')
  expect(hash(MARK)).toBe('608eab4aead1144917440c989aabb4e33ca756a613464cac809e8b6f9010722f')
  expect(hash(WORD)).toBe('65cd265f9082754b3345ac624bd420f87a569e3c9c7a62adb570083fcee4f81c')
  expect(paths(svg('logo.svg'))).toEqual([MARK])
  expect(paths(svg('wordmark.svg'))).toEqual([WORD])
  expect(paths(svg('icon.svg')).at(-1)).toBe(MARK)
  const lockup = renderToStaticMarkup(createElement(Wordmark, { height: 22 }))
  expect(paths(lockup)).toEqual([MARK, WORD])
  expect(lockup).toContain('viewBox="0 0 144 32"')
  // the mark in the brand's accent, the lettering in the theme's ink
  expect(lockup).toContain('fill="var(--accent)" transform="translate(0 4) scale(1)"')
  expect(lockup).toContain('class="fill-ink" transform="translate(31 24.1) scale(1)"')
})

it('keeps the small mark in its square and fills 59% of the Mac tile, centred', () => {
  const corner = renderToStaticMarkup(createElement(Logo, { size: 18, className: 'corner-brand' }))
  expect(paths(corner)).toEqual([MARK])
  expect(corner).toContain('width="18" height="18"')
  expect(corner).toContain('fill="currentColor"')
  expect(corner).toContain(MARK_FIT)
  const icon = svg('icon.svg')
  const [, x, y, scale] = icon.match(/<g fill="#[0-9a-f]{6}" transform="translate\(([^ ]+) ([^)]+)\) scale\(([^)]+)\)">/)!.map(Number)
  // Splice spans x 2–22 and y 3.5–20.5 of its 24 units; the tile is 908 wide (58 to 966)
  expect(20 * scale / 908).toBeCloseTo(.59, 2)
  expect(x + 12 * scale).toBeCloseTo(512, 0)
  expect(y + 12 * scale).toBeCloseTo(512, 0)
})
