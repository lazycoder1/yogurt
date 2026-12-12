import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const styles = ['styles', 'workspace', 'setup'].map(name =>
  readFileSync(new URL(`../src/renderer/src/${name}.css`, import.meta.url), 'utf8'),
).join('\n')

it('keeps a flat face on bordered controls, including selected, paused and processing states', () => {
  const controls = [
    '.workspace-button', '.note-recording-group', '.note-record-action',
    '.note-resume-action', '.citation-tabs button', '.modal-button', '.ob-button',
    '.settings-select', '.settings-toggle',
    // the recording pill's mark and wave: no glow in either theme
    '.widget-details',
  ]
  const rules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  for (const control of controls) {
    const matches = rules.filter(([, selector]) => selector.includes(control) && !selector.includes('.primary') && !selector.includes('.settings-toggle[aria-checked=true]'))
    expect(matches.length, control).toBeGreaterThan(0)
    for (const [, selector, declarations] of matches) {
      expect(declarations, selector).not.toMatch(/box-shadow\s*:(?!\s*none\b)|gradient\(|drop-shadow\(/)
    }
  }
})

it('fills primary controls with the Sundial orange and dark ink, while standalone accents follow the theme', () => {
  const values = (token: string, source = styles) => [...source.matchAll(new RegExp('(?:^|[;{\\s])' + token + ':\\s*([^;]+);', 'g'))].map(match => match[1])
  // light, then dark: a warm orange fill; white on it would fail contrast, so the ink is near-black in both
  expect(values('--primary')).toEqual(['#F0913A', '#F09B52'])
  expect(values('--primary-ink')).toEqual(['#251C13'])
  expect(values('--accent')).toEqual(['#94480F', '#FBB579'])
  // the search palette keeps its quiet selection, and its accents follow the brand like the rest of the app
  const palette = styles.split('\n.menu-entry.search-panel {')[1]?.split('}')[0]
  expect(palette).toBeDefined()
  expect(values('--selected', palette)).toEqual(['var(--control-hover)'])
  expect(values('--accent', palette)).toEqual([])
  // The recording pill is dark in both themes, so its accent is the same light orange in each.
  expect(values('--pill-accent')).toEqual(['#F6B074', '#F6B074'])
})

it('keeps primary buttons flat with a darker edge, the split divider in that edge, and pressed depth only on standalone buttons', () => {
  expect(styles).toMatch(/\.workspace-button\.primary \{[^}]*background:var\(--primary\);border-color:var\(--primary-border\);color:var\(--primary-ink\);/)
  expect(styles).toMatch(/\.workspace-button\.primary:active:not\(:disabled\):not\(:where\(\.recording-split \*\)\) \{[^}]*transform:scale\(\.97\)/)
  expect(styles).toMatch(/\.workspace-button\.primary\.recording-chevron \{[^}]*border-inline-start:1px solid var\(--primary-border\);/)
  expect(styles).not.toMatch(/\.workspace-button\.primary \{[^}]*gradient\(/)
})

it('sizes the note header and its loading placeholders from the standard button height', () => {
  expect(styles).toContain('--button-height: 30px')
  for (const selector of ['.ghost-btn,.workspace-button', '.note-chip, .note-record-action', '.note-recording-group[data-recording=true]', '.note-finishing', '.loading-note-chip']) {
    const rule = styles.split(`\n${selector} {`)[1]?.split('}')[0]
    expect(rule, selector).toContain('height:var(--button-height)')
  }
  expect(styles).toMatch(/\.note-folder-name \{[^}]*height:100%/)
  expect(styles).toMatch(/\.note-recording-group\[data-recording=true\] \.note-record-action \{[^}]*height:100%/)
})
