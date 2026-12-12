import { msg } from './i18n'
import { FREEZE_SHORTCUT } from './teardown'

/**
 * Teardown's keys, in one place: the shortcut that freezes the screen during a recording, and the keys the freeze
 * overlay (windows/Teardown.tsx) answers to. The Keyboard shortcuts sheet lists them from here, so when the overlay's
 * keys change, change them here too. Labels are English, marked with msg() and shown through t().
 */

export type TeardownTool = 'pen' | 'highlighter' | 'text' | 'eraser' | 'shapes'

/** the dock's tools in order: each has its letter, and its place in the dock is its digit (1 for the first) */
export const TEARDOWN_TOOLS: readonly { id: TeardownTool; key: string; label: string }[] = [
  { id: 'pen', key: 'p', label: msg('Pen') },
  { id: 'highlighter', key: 'h', label: msg('Highlighter') },
  { id: 'text', key: 't', label: msg('Type') },
  { id: 'eraser', key: 'e', label: msg('Eraser') },
  // line, arrow, rectangle, ellipse or numbered step, chosen in its popover (no key per shape)
  { id: 'shapes', key: 's', label: msg('Shapes') },
]

/**
 * One row: global rows are Electron accelerators (Alt+Shift+3), shown the way Settings shows its shortcuts;
 * the rest are written the Mac's way (⌘Z, ↵, esc) and shown as this computer writes them. Several keys do the same.
 */
export type TeardownShortcut = { id: string; label: string; keys: readonly string[]; global?: true }

export const TEARDOWN_SHORTCUTS: readonly TeardownShortcut[] = [
  { id: 'freeze', label: msg('Freeze the screen while recording'), keys: [FREEZE_SHORTCUT], global: true },
  ...TEARDOWN_TOOLS.map((tool, i) => ({ id: tool.id, label: tool.label, keys: [tool.key.toUpperCase(), String(i + 1)] })),
  { id: 'undo', label: msg('Undo'), keys: ['⌘Z'] },
  { id: 'redo', label: msg('Redo'), keys: ['⇧⌘Z'] },
  { id: 'save', label: msg('Save to transcript'), keys: ['↵'] },
  { id: 'save-typing', label: msg('Save while typing'), keys: ['⌘↵'] },
  // Esc while typing finishes the text; with marks on the frame, the first warns and the second discards
  { id: 'cancel', label: msg('Cancel'), keys: ['esc'] },
]
