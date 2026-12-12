import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const root = new URL('../src/renderer/src/', import.meta.url)
const css = readFileSync(new URL('styles.css', root), 'utf8')

it("resolves the theme's display and UI families to bundled, licensed woff2 files", () => {
  const families = [...css.matchAll(/--font-(?:display|ui):\s*"([^"]+)"/g)].map(m => m[1])
  expect(new Set(families)).toEqual(new Set(['EB Garamond', 'Figtree']))
  const faces = [...css.matchAll(/@font-face \{([^}]+)\}/g)].map(m => m[1])
  for (const family of families) {
    const face = faces.find(body => body.includes(`font-family:"${family}"`))!
    expect(face, family).toBeTruthy()
    const src = face.match(/src:url\("\.\/(assets\/fonts\/[^"]+\.woff2)"\) format\("woff2"\)/)![1]
    const file = readFileSync(new URL(src, root))
    expect(file.subarray(0, 4).toString('latin1'), src).toBe('wOF2')
    // big enough that Vite ships a file rather than inlining a data: URL
    expect(file.length).toBeGreaterThan(4096)
    const licence = new URL(`assets/fonts/${family.replace(/ /g, '')}-OFL.txt`, root)
    expect(existsSync(licence), family).toBe(true)
    expect(readFileSync(licence, 'utf8')).toContain('SIL Open Font License, Version 1.1')
  }
  // nothing from the network: every font source is a local file
  expect(css).not.toMatch(/@font-face[^}]*url\(["']?(?:https?:)?\/\//)
  expect(css).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/)
  const config = readFileSync(new URL('../electron.vite.config.ts', import.meta.url), 'utf8')
  expect(config).toMatch(/font-src 'self'/)
})
