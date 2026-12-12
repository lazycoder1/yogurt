import { afterEach, describe, expect, it } from 'vitest'
import { TEARDOWN_SHORTCUTS, TEARDOWN_TOOLS } from '../src/shared/teardownShortcuts'
import { FREEZE_SHORTCUT } from '../src/shared/teardown'
import { freezeShortcuts } from '../src/renderer/src/components/Shortcuts'

const w = globalThis as unknown as { window?: unknown }
const asOs = (os: string) => { w.window = { yogurt: { os } } }
afterEach(() => { delete w.window })

describe("Teardown's keys, in one list", () => {
  it('gives no key to two things', () => {
    const all = TEARDOWN_SHORTCUTS.flatMap((s) => s.keys.map((k) => (s.global ? `global ${k}` : k.toLowerCase())))
    expect(all.filter((k, i) => all.indexOf(k) !== i)).toEqual([])
    expect(new Set(TEARDOWN_SHORTCUTS.map((s) => s.id)).size).toBe(TEARDOWN_SHORTCUTS.length)
  })
  it('starts with the freeze key, then each tool in dock order by its letter and its place, then undo, redo, save and cancel', () => {
    expect(TEARDOWN_SHORTCUTS[0]).toEqual({ id: 'freeze', label: 'Freeze the screen while recording', keys: [FREEZE_SHORTCUT], global: true })
    expect(TEARDOWN_SHORTCUTS.slice(1, 1 + TEARDOWN_TOOLS.length).map((s) => [s.id, ...s.keys])).toEqual(TEARDOWN_TOOLS.map((tool, i) => [tool.id, tool.key.toUpperCase(), String(i + 1)]))
    expect(TEARDOWN_SHORTCUTS.slice(1 + TEARDOWN_TOOLS.length).map((s) => s.id)).toEqual(['undo', 'redo', 'save', 'save-typing', 'cancel'])
  })
})

describe('the Keyboard shortcuts sheet', () => {
  it("lists them the Mac's way on a Mac", () => {
    asOs('darwin')
    const rows = freezeShortcuts()
    expect(rows[0]).toEqual(['Freeze the screen while recording', '⌥⇧3'])
    expect(rows).toContainEqual(['Pen', 'P / 1'])
    expect(rows).toContainEqual(['Redo', '⇧⌘Z'])
    expect(rows).toContainEqual(['Save while typing', '⌘↵'])
    expect(rows).toHaveLength(TEARDOWN_SHORTCUTS.length)
  })
  it('in Windows words on Windows, with no Mac symbols', () => {
    asOs('win32')
    const rows = freezeShortcuts()
    expect(rows[0]).toEqual(['Freeze the screen while recording', 'Alt+Shift+3'])
    expect(rows).toContainEqual(['Undo', 'Ctrl+Z'])
    expect(rows).toContainEqual(['Redo', 'Ctrl+Shift+Z'])
    expect(rows.map(([, k]) => k).join(' ')).not.toMatch(/[⌘⇧⌥⌃]/)
  })
})
