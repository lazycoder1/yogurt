import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecordingIndicator } from '../src/shared/types'
import { QUIET_HEIGHT, QUIET_MARGIN, QUIET_WIDTH, type DisplayNotch, type WidgetLayout } from '../src/shared/widgetMorph'

/** the resting pill is a narrow column: 42pt wide, its height measured by the renderer */
const PILL = { width: QUIET_WIDTH, height: QUIET_HEIGHT }

type Display = Pick<Electron.Display, 'id' | 'bounds' | 'workArea'>

function display(id: number, x: number, y: number, width: number, height: number): Display {
  const bounds = { x, y, width, height }
  return { id, bounds, workArea: { ...bounds } }
}

const state = vi.hoisted(() => ({
  cursor: { x: 500, y: 400 },
  displayEvents: new Map<string, () => void>(),
  handlers: new Map<string, (...args: any[]) => unknown>(),
  start: null as null | ((meeting: any) => void),
  stop: null as null | ((meeting: any) => void),
  change: null as null | ((meeting: any) => void),
  recording: null as null | ((event: any) => void),
  windows: [] as any[],
  notifications: [] as any[],
  fake: false,
  stopPending: false,
  supported: true,
  finished: vi.fn<() => Promise<void>>(),
  displays: [] as Display[],
}))
function displayAt(x: number) {
  const distance = ({ bounds }: Display) => Math.max(bounds.x - x, x - (bounds.x + bounds.width - 1), 0)
  return state.displays.reduce((a, b) => distance(b) < distance(a) ? b : a)
}
vi.mock('electron', () => ({
  BrowserWindow: class {
    static getAllWindows() { return state.windows }
    bounds: any; options: any; dead = false; listeners = new Map<string, () => void>()
    webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isLoadingMainFrame: vi.fn(() => false), setBackgroundThrottling: vi.fn() })
    constructor(options: any) { this.options = options; this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; state.windows.push(this) }
    getBounds() { return { ...this.bounds } }
    setBounds(bounds: any) { this.bounds = bounds }
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    // Electron keeps this flag through level and Space changes; only this call changes it
    hiddenInMissionControl = false
    setHiddenInMissionControl = vi.fn((hidden: boolean) => { this.hiddenInMissionControl = hidden })
    setIgnoreMouseEvents = vi.fn()
    isDestroyed() { return this.dead }
    isVisible() { return false }
    on(name: string, fn: () => void) { this.listeners.set(name, fn) }
    hide = vi.fn()
    showInactive() {}
    destroy() { this.dead = true; this.listeners.get('closed')?.() }
    close() { this.destroy() }
    loadFile() { return Promise.resolve() }
  },
  ipcMain: { on: state.handlers.set.bind(state.handlers), handle: state.handlers.set.bind(state.handlers) },
  Notification: class {
    static isSupported() { return state.supported }
    options: any
    show = vi.fn(); close = vi.fn(); on = vi.fn()
    constructor(options: any) { this.options = options; state.notifications.push(this) }
  },
  screen: {
    getCursorScreenPoint: () => state.cursor,
    on: (name: string, fn: () => void) => state.displayEvents.set(name, fn),
    removeListener: (name: string) => state.displayEvents.delete(name),
    getAllDisplays: () => state.displays,
    getDisplayNearestPoint: (p: { x: number }) => displayAt(p.x),
    getDisplayMatching: (b: { x: number; width: number }) => displayAt(b.x + b.width / 2),
  },
}))
vi.mock('../src/main/paths', () => ({ isFake: () => state.fake }))
vi.mock('../src/main/capture', () => ({ onRecordingEvent: (fn: (event: any) => void) => { state.recording = fn }, recordingFinished: () => state.finished() }))
vi.mock('../src/main/meeting', () => ({
  onMeetingStart: (fn: (meeting: any) => void) => { state.start = fn },
  onMeetingChange: (fn: (meeting: any) => void) => { state.change = fn }, onMeetingStop: (fn: (meeting: any) => void) => { state.stop = fn }, stopSavePending: () => state.stopPending,
}))

const send = (channel: string, ...args: unknown[]) => state.handlers.get(channel)!({ sender: win.webContents }, ...args)
let win: any
const open = vi.fn()
const stop = vi.fn()
const onScreenChanged = vi.fn()
let indicator: RecordingIndicator
let notch: DisplayNotch | null
let foreground: boolean
let widget: ReturnType<typeof import('../src/main/widget').createWidget>
beforeEach(async () => {
  vi.useFakeTimers()
  state.cursor = { x: 500, y: 400 }
  state.displays = [display(1, 0, 0, 1200, 800), display(2, -1000, -200, 1000, 900)]
  vi.stubEnv('YOGURT_BACKGROUND', '0')
  vi.resetModules(); state.handlers.clear(); state.windows.length = 0
  state.notifications.length = 0; state.fake = false; state.stopPending = false; state.supported = true
  state.finished.mockReset().mockResolvedValue(); open.mockReset(); stop.mockReset(); onScreenChanged.mockReset()
  const { createWidget } = await import('../src/main/widget')
  indicator = 'pill'; notch = null; foreground = false
  widget = createWidget({ open, stop, foreground: () => foreground, platform: 'darwin', recordingIndicator: () => indicator, notch: () => notch, onScreenChanged })
  state.start!({ id: 'meeting', title: 'Review', startedAt: 0 })
  win = state.windows[0]
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs() })

describe('floating recorder placement', () => {
  it('uses one transparent, non-activating window with clicks initially passing through', () => {
    expect(state.windows).toHaveLength(1)
    expect(win.options).toMatchObject({ type: 'panel', transparent: true, frame: false, acceptFirstMouse: true, hasShadow: false, roundedCorners: false, focusable: false })
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true })
    expect(widget.snapshot().bounds).toMatchObject(PILL)
  })
  it('is only the capsule and its shadow, so no transparent window covers other apps', () => {
    const pill = widget.snapshot().bounds!
    expect(win.options).toMatchObject({ x: pill.x - QUIET_MARGIN, y: pill.y - QUIET_MARGIN, width: QUIET_WIDTH + 2 * QUIET_MARGIN, height: QUIET_HEIGHT + 2 * QUIET_MARGIN })
    expect(win.getBounds()).toEqual({ x: pill.x - 6, y: pill.y - 6, width: 48, height: 108 })
  })
  it('rests against the right edge of the work area, a little above the middle, until dragged', () => {
    const area = state.displays[0].workArea, b = widget.snapshot().bounds!
    expect(b.x + b.width).toBe(area.x + area.width - 12)
    expect(b.y).toBe(Math.round(area.y + area.height * 0.38))
    expect(b.height).toBeGreaterThan(b.width)
  })
  it('uses a tool window on Windows without taking focus', async () => {
    const { createWidget } = await import('../src/main/widget')
    createWidget({ open, stop: vi.fn(), foreground: () => false, windowOs: 'win32', platform: 'win32' })
    state.start!({ id: 'meeting2', title: 'Review', startedAt: 0 })
    expect(state.windows.at(-1).options).toMatchObject({ type: 'toolbar', focusable: false, skipTaskbar: true })
  })
  it('on Linux, never takes keyboard focus: a notification window, not a tool window (#193)', async () => {
    const { createWidget } = await import('../src/main/widget')
    createWidget({ open, stop: vi.fn(), foreground: () => false, windowOs: 'linux', platform: 'linux' })
    state.start!({ id: 'meeting2', title: 'Review', startedAt: 0 })
    expect(state.windows.at(-1).options).toMatchObject({ type: 'notification', focusable: false, skipTaskbar: true })
  })
  it('on Linux, hides a stopped pill and destroys it only once the next recording has its own', async () => {
    // X11: Electron crashes on a window destroyed while the X server still answers about its size (a quick stop)
    const { createWidget } = await import('../src/main/widget')
    const linux = createWidget({ open, stop: vi.fn(), foreground: () => false, platform: 'linux' })
    state.start!({ id: 'first', title: 'Review', startedAt: 0 })
    const first = state.windows.at(-1)
    state.stop!({ id: 'first' })
    expect(first.dead).toBe(false)
    expect(first.hide).toHaveBeenCalled()
    expect(linux.snapshot().bounds).toBeNull()
    state.start!({ id: 'second', title: 'Next', startedAt: 1 })
    const second = state.windows.at(-1)
    expect(second).not.toBe(first)
    expect(first.dead).toBe(true)
    expect(second.dead).toBe(false)
    // the old window's closed event leaves the new one in place
    expect(linux.snapshot().bounds).not.toBeNull()
  })
  it('closes a loaded pill at once on macOS', () => {
    state.stop!({ id: 'meeting' })
    expect(win.dead).toBe(true)
  })
  it('a quick stop hides a still-loading pill and closes only that window when loading ends', () => {
    win.webContents.isLoadingMainFrame.mockReturnValue(true)
    state.stop!({ id: 'meeting' })
    expect(win.dead).toBe(false)
    expect(win.hide).toHaveBeenCalled()
    expect(widget.snapshot().bounds).toBeNull()

    state.start!({ id: 'next', title: 'Next meeting', startedAt: 1 })
    const next = state.windows.at(-1)
    send('widget:open')
    send('widget:stop')
    expect(open).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    win.webContents.emit('did-stop-loading')
    expect(win.dead).toBe(true)
    expect(next.dead).toBe(false)
    expect(widget.owns(next.webContents)).toBe(true)
  })
  it('moves the surface and pill together and remembers the pill for the next meeting', () => {
    const before = widget.snapshot().bounds!, frame = win.getBounds()
    send('widget:drag', -100, 10); send('widget:drag-end')
    const chosen = widget.snapshot().bounds!
    expect(chosen).toEqual({ ...before, x: before.x - 100, y: before.y + 10 })
    expect(win.getBounds()).toEqual({ ...frame, x: frame.x - 100, y: frame.y + 10 })
    // a taller pill keeps its top edge, and the window grows around it
    send('widget:size', QUIET_WIDTH, 143)
    expect(widget.snapshot().bounds).toEqual({ ...chosen, height: 143 })
    expect(win.getBounds()).toEqual({ ...frame, x: frame.x - 100, y: frame.y + 10, height: 143 + 12 })
    const resized = widget.snapshot().bounds
    state.stop!({ id: 'meeting' })
    state.start!({ id: 'next', title: 'Next meeting', startedAt: 1 })
    expect(widget.snapshot().bounds).toEqual(resized)
  })
  it('drags the capsule to every work area edge, its window moving with it, without moving it on release', async () => {
    const { widgetLayout } = await import('../src/shared/widgetMorph')
    const area = state.displays[0].workArea
    area.y = 24; area.height = 776
    state.displayEvents.get('display-metrics-changed')!()
    const before = widget.snapshot().bounds!, layout = widgetLayout(before, area)
    send('widget:surface', { ...layout.pill, radius: QUIET_WIDTH / 2 })
    send('widget:pressed', true)
    const frame = win.getBounds()
    send('widget:drag', -100, 10)
    expect(win.getBounds()).toEqual({ ...frame, x: frame.x - 100, y: frame.y + 10 })
    expect(widget.snapshot().bounds).toEqual({ ...before, x: before.x - 100, y: before.y + 10 })
    let previous = { x: before.x - 100, y: before.y + 10 }
    try {
      for (const target of [{ x: 500, y: 24 }, { x: 0, y: 24 }, { x: 0, y: 800 - QUIET_HEIGHT }, { x: 1200 - QUIET_WIDTH, y: 800 - QUIET_HEIGHT }, { x: 1200 - QUIET_WIDTH, y: 24 }]) {
        send('widget:drag', target.x - previous.x, target.y - previous.y)
        const next = win.webContents.send.mock.calls.filter(([channel]: [string]) => channel === 'widget:layout').at(-1)[1]
        expect({ x: next.bounds.x + next.pill.x, y: next.bounds.y + next.pill.y }).toEqual(target)
        expect(win.getBounds()).toEqual(widgetLayout({ ...before, ...target }, area).bounds)
        expect(win.getBounds().width).toBeLessThanOrEqual(48)
        expect(win.getBounds().height).toBeLessThanOrEqual(108)
        previous = target
      }
      const dropped = win.getBounds()
      send('widget:drag-end'); send('widget:pressed', false)
      expect(widget.snapshot().bounds).toEqual({ ...before, ...previous })
      expect(win.getBounds()).toEqual(dropped)
      expect(state.windows).toHaveLength(1)
    } finally { area.y = 0; area.height = 800 }
  })
  it('defers pill sizing while pressed and keeps the top and right edges fixed afterward', () => {
    const before = widget.snapshot().bounds!
    send('widget:pressed', true); send('widget:size', QUIET_WIDTH, 134)
    expect(widget.snapshot().bounds).toEqual(before)
    send('widget:pressed', false); send('widget:size', QUIET_WIDTH, 134)
    expect(widget.snapshot().bounds).toEqual({ ...before, height: 134 })
    send('widget:size', 60, 134)
    expect(widget.snapshot().bounds).toEqual({ ...before, x: before.x + before.width - 60, width: 60, height: 134 })
  })
  it('refits its window around the size the capsule reports', () => {
    const initial = widget.snapshot().bounds!, right = initial.x + initial.width
    for (const height of [135, QUIET_HEIGHT]) {
      send('widget:size', QUIET_WIDTH, height)
      expect(widget.snapshot().bounds).toEqual({ ...initial, height, x: right - QUIET_WIDTH })
      expect(win.getBounds()).toEqual({ x: initial.x - 6, y: initial.y - 6, width: 48, height: height + 12 })
    }
  })
  it('crosses to a negative-coordinate display with successive small deltas', () => {
    const before = widget.snapshot().bounds!
    send('widget:drag', -before.x, 0)
    for (let n = 0; n < 45; n++) send('widget:drag', -4, -2)
    send('widget:drag-end')
    expect(widget.snapshot().bounds).toMatchObject({ x: -180, y: before.y - 90 })
    expect(win.getBounds().x).toBeGreaterThanOrEqual(-1000)
  })
  it('turns inward at both screen edges without changing the pill anchor', () => {
    send('widget:drag', 9999, 9999); send('widget:drag-end')
    expect(widget.snapshot().bounds).toEqual({ x: 1200 - PILL.width, y: 800 - PILL.height, ...PILL })
    // its shadow is trimmed at the screen edge, never the capsule
    expect(win.getBounds()).toEqual({ x: 1200 - PILL.width - 6, y: 800 - PILL.height - 6, width: PILL.width + 6, height: PILL.height + 6 })
    send('widget:drag', -9999, -9999); send('widget:drag-end')
    expect(widget.snapshot().bounds).toEqual({ x: -1000, y: -200, ...PILL })
    expect(win.getBounds()).toMatchObject({ x: -1000, y: -200 })
  })
  it('refits after display changes and removes its display listeners on stop', () => {
    send('widget:drag', 9999, 9999); send('widget:drag-end')
    const area = state.displays[0].workArea, height = area.height
    try {
      area.height = 300
      state.displayEvents.get('display-metrics-changed')!()
      expect(widget.snapshot().bounds!.y).toBe(300 - PILL.height)
      expect(win.getBounds()).toEqual({ x: 1200 - PILL.width - 6, y: 300 - PILL.height - 6, width: PILL.width + 6, height: PILL.height + 6 })
      state.stop!({ id: 'meeting' })
      expect(state.displayEvents.size).toBe(0)
    } finally { area.height = height }
  })
  it('rejects malformed sizing, hit regions and foreign senders', () => {
    const before = widget.snapshot().bounds, ignores = win.setIgnoreMouseEvents.mock.calls.length
    for (const pair of [[NaN, 1], [1, Infinity], ['2', 3], [1, undefined]]) send('widget:drag', ...pair)
    for (const pair of [[NaN, 42], [601, 42], [0, 0], [118, 400], [42, 20], [42, '102'], [30, 96]]) send('widget:size', ...pair)
    state.handlers.get('widget:drag')!({ sender: {} }, 20, 20)
    for (const shape of [null, {}, { x: 0, y: 0, width: 340, height: 400, radius: NaN }]) send('widget:surface', shape)
    expect(widget.snapshot().bounds).toEqual(before)
    expect(win.setIgnoreMouseEvents.mock.calls.length).toBe(ignores)
  })
  it('passes clicks only in the shadow and the capsule\'s corners, and keeps pointer capture during a drag', () => {
    const b = win.getBounds(), surface = { x: 6, y: 6, width: QUIET_WIDTH, height: QUIET_HEIGHT, radius: QUIET_WIDTH / 2 }
    state.cursor = { x: b.x + 24, y: b.y + 50 }
    send('widget:surface', surface)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })
    for (const [x, y, ignored] of [[1, 50, true], [24, 1, true], [7, 7, true], [24, 12, false], [24, 98, false], [47, 107, true]] as const) {
      state.cursor = { x: b.x + x, y: b.y + y }
      vi.advanceTimersByTime(16)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(ignored, { forward: true })
    }
    send('widget:pressed', true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })
    send('widget:pressed', false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  })
  it('takes a click that lands on a control before any pointer check (the pointer is elsewhere until then)', () => {
    const b = win.getBounds()
    state.cursor = { x: b.x - 400, y: b.y - 400 }
    send('widget:surface', { x: 6, y: 6, width: QUIET_WIDTH, height: QUIET_HEIGHT, radius: QUIET_WIDTH / 2 })
    vi.advanceTimersByTime(1000)
    // nothing behind the window is covered by it, so it need not pass clicks through while the pointer is away
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })
  })
  it('checks the pointer at frame rate only over the window, slowly elsewhere, and not at all while hidden', () => {
    const b = win.getBounds(), surface = { x: 6, y: 6, width: QUIET_WIDTH, height: QUIET_HEIGHT, radius: QUIET_WIDTH / 2 }
    state.cursor = { x: b.x - 400, y: b.y - 400 }
    send('widget:surface', surface)
    state.cursor = { x: b.x + 1, y: b.y + 50 }
    vi.advanceTimersByTime(16)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })
    vi.advanceTimersByTime(250)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    state.cursor = { x: b.x + 24, y: b.y + 50 }
    vi.advanceTimersByTime(16)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: true, at: 100 })
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    const calls = win.setIgnoreMouseEvents.mock.calls.length, sent = win.webContents.send.mock.calls.length
    vi.advanceTimersByTime(5000)
    expect(win.setIgnoreMouseEvents.mock.calls.length).toBe(calls)
    expect(win.webContents.send.mock.calls.length).toBe(sent)
  })
  it('keeps the window and anchor through warnings, pause and resume, and forwards live words there', () => {
    const chosen = widget.snapshot().bounds
    state.recording!({ t: 'warn', code: 'no-mic' })
    expect(widget.snapshot().view?.note?.code).toBe('no-mic')
    expect(state.windows).toHaveLength(1)
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: true, at: 100 })
    expect(widget.snapshot().visible).toBe(false)
    expect(win.dead).toBe(false)
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: false, at: 200 })
    expect(widget.snapshot().visible).toBe(true)
    expect(widget.snapshot().bounds).toEqual(chosen)
    widget.transcript('transcript:partial', { text: 'Actual incoming words' })
    expect(win.webContents.send).toHaveBeenCalledWith('transcript:partial', { text: 'Actual incoming words' })
    state.stop!({ id: 'meeting' })
    expect(win.dead).toBe(true)
  })
})

describe('finished meeting notifications', () => {
  const stopped = { id: 'meeting', title: 'Review', state: 'stopped', endedAt: 100 }
  const finish = () => { state.stop!(stopped); state.change!(stopped) }
  it('notifies once after the recording settles, closes the pill, and opens that note on click', async () => {
    let settle!: () => void
    state.finished.mockReturnValue(new Promise<void>((resolve) => { settle = resolve }))
    finish(); finish(); state.change!(stopped)
    expect(widget.snapshot()).toMatchObject({ visible: false, bounds: null, notice: null, view: { kind: 'captured' } })
    expect(win.dead).toBe(true)
    expect(state.notifications).toHaveLength(0)
    settle(); await Promise.resolve()
    expect(state.notifications).toHaveLength(1)
    const notice = state.notifications[0]
    expect(notice.options).toEqual({ title: 'Meeting captured', body: 'Review', silent: true })
    expect(notice.show).toHaveBeenCalledOnce()
    notice.on.mock.calls.find(([name]: [string]) => name === 'click')[1]()
    expect(open).toHaveBeenCalledWith('meeting')
    state.change!({ ...stopped, title: 'New title' })
    await Promise.resolve()
    expect(state.notifications).toHaveLength(1)
  })
  it('skips the success banner when the person ended it from the pill, but keeps the in-app notice', async () => {
    send('widget:stop')
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice).toMatchObject({ title: 'Meeting captured', body: 'Review' })
    expect(state.notifications).toHaveLength(0)
  })
  it('skips the success banner when Yogurt was in front, but still warns', async () => {
    vi.resetModules()
    const { createWidget } = await import('../src/main/widget')
    widget = createWidget({ open, stop: vi.fn(), foreground: () => true, platform: 'darwin' })
    state.start!({ id: 'meeting', title: 'Review', startedAt: 0 })
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice).toMatchObject({ title: 'Meeting captured' })
    expect(state.notifications).toHaveLength(0)
    state.start!({ id: 'meeting', title: 'Review', startedAt: 0 })
    state.recording!({ t: 'gave-up' })
    finish(); await Promise.resolve()
    expect(state.notifications).toHaveLength(1)
  })
  it('uses the existing save warning and does not notify again when Retry succeeds', async () => {
    state.stopPending = true
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice?.title).toBe('Recording stopped. Open Teardown to finish saving.')
    expect(widget.snapshot().view?.note?.text).toBe('Recording stopped. Open Teardown to finish saving.')
    state.stopPending = false; state.change!(stopped)
    await Promise.resolve()
    expect(state.notifications).toHaveLength(1)
    expect(widget.snapshot().visible).toBe(false)
    expect(widget.snapshot().view?.note).toBeNull()
  })
  it('uses the existing stopped warning after capture gives up, rather than claiming completion', async () => {
    state.recording!({ t: 'gave-up' })
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice?.title).toBe('Recording stopped. Your notes are safe.')
    expect(state.notifications[0].options.title).not.toBe('Meeting captured')
  })
  it('notifies for each explicit recording session, including finishing a paused or resumed note', async () => {
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: true, at: 50 })
    finish(); await Promise.resolve()
    expect(state.notifications).toHaveLength(1)
    state.start!({ id: 'meeting', title: 'Review', startedAt: 0, resume: { startedAt: 200, capturedMs: 50 } })
    finish(); await Promise.resolve()
    expect(state.notifications).toHaveLength(2)
  })
  it.each(['fake', 'background', 'unsupported'] as const)('does not deliver a native notification in %s mode', async (mode) => {
    if (mode === 'background') {
      vi.stubEnv('YOGURT_BACKGROUND', '1'); vi.resetModules()
      const { createWidget } = await import('../src/main/widget')
      widget = createWidget({ open, stop: vi.fn(), foreground: () => false, platform: 'darwin' })
      state.start!({ id: 'meeting', title: 'Review', startedAt: 0 })
    } else if (mode === 'fake') state.fake = true
    else state.supported = false
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice).toMatchObject({ title: 'Meeting captured', body: 'Review' })
    expect(state.notifications).toHaveLength(0)
  })
  it('does not notify for startup/recovery changes without a recording started in this run', async () => {
    vi.resetModules()
    const { createWidget } = await import('../src/main/widget')
    widget = createWidget({ open, stop: vi.fn(), foreground: () => false, platform: 'darwin' })
    finish(); await Promise.resolve()
    expect(widget.snapshot().notice).toBeNull()
    expect(state.notifications).toHaveLength(0)
  })
})

describe('hidden, the recorder does no work (the audit: its 4/s clock and meter kept running behind the main window)', () => {
  it('is throttled like any hidden window while Yogurt is in front, and runs freely while it floats', async () => {
    let front = true
    const { createWidget } = await import('../src/main/widget')
    const w = createWidget({ open, stop: vi.fn(), foreground: () => front, platform: 'darwin' })
    state.start!({ id: 'meeting3', title: 'Review', startedAt: 0 })
    const win3 = state.windows.at(-1)
    send('widget:size', PILL.width, PILL.height)
    w.visibilityChanged()
    expect(win3.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    front = false
    w.visibilityChanged()
    expect(win3.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)
  })
})

it('hides an expanded pill immediately and keeps the note recording and warning active', () => {
  const show = vi.spyOn(win, 'showInactive')
  const hide = vi.spyOn(win, 'hide')
  send('widget:surface', { x: 0, y: 0, width: 310, height: 200, radius: 10 })
  expect(show).toHaveBeenCalled()
  show.mockClear()
  indicator = 'off'; widget.visibilityChanged()
  expect(hide).toHaveBeenCalled()
  state.recording!({ t: 'warn', code: 'falling-behind' })
  expect(widget.snapshot()).toMatchObject({ visible: false, view: { kind: 'recording', note: { text: 'Teardown is falling behind. Some lines may be missing.' } } })
  expect(win.webContents.send).toHaveBeenCalledWith('widget:reset')
  expect(show).not.toHaveBeenCalled()
  expect(state.notifications).toHaveLength(0)
  indicator = 'pill'; widget.visibilityChanged()
  expect(widget.snapshot().visible).toBe(true)
  expect(show).toHaveBeenCalledOnce()
})

describe('on screen, for the menu bar’s timer (Y593: one live timer)', () => {
  it('a pill counts once painted, and not while paused, behind Yogurt, set to Off, or stopped; each change is reported once', () => {
    expect(widget.onScreen()).toBe(false) // shown, but its window waits for the first paint
    send('widget:surface', { x: 0, y: 0, ...PILL, radius: 10 })
    expect(widget.onScreen()).toBe(true)
    expect(onScreenChanged).toHaveBeenCalledTimes(1)
    widget.visibilityChanged()
    expect(onScreenChanged).toHaveBeenCalledTimes(1)
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: true, at: 100 })
    expect(widget.onScreen()).toBe(false) // the pill hides while paused
    state.recording!({ t: 'paused', meetingId: 'meeting', paused: false, at: 200 })
    expect(widget.onScreen()).toBe(true)
    foreground = true; widget.visibilityChanged()
    expect(widget.onScreen()).toBe(false)
    foreground = false; indicator = 'off'; widget.visibilityChanged()
    expect(widget.onScreen()).toBe(false)
    indicator = 'pill'; widget.visibilityChanged()
    expect(widget.onScreen()).toBe(true)
    expect(onScreenChanged).toHaveBeenCalledTimes(5)
    state.stop!({ id: 'meeting' })
    expect(widget.onScreen()).toBe(false)
    expect(onScreenChanged).toHaveBeenCalledTimes(6)
  })
  it('clicking the pill to open the note takes it off screen at once', () => {
    send('widget:surface', { x: 0, y: 0, ...PILL, radius: 10 })
    onScreenChanged.mockClear()
    send('widget:open')
    expect(widget.onScreen()).toBe(false)
    expect(onScreenChanged).toHaveBeenCalledOnce()
  })
})

describe('the MacBook notch during a background recording', () => {
  const measured = { displayId: 1, left: 771, right: 956, height: 32 }
  const layout = () => send('widget:layout') as WidgetLayout
  let primary: Display, builtIn: Display, other: Display

  beforeEach(() => {
    state.stop!({ id: 'meeting' })
    primary = display(7, 0, 0, 2560, 1440)
    builtIn = display(1, -1728, 120, 1728, 1117)
    other = display(9, 2560, 0, 1920, 1080)
    state.displays = [primary, other, builtIn]
    indicator = 'notch'; notch = measured
    state.start!({ id: 'sample', title: 'Review', startedAt: Date.now() - 97_000 })
    win = state.windows.at(-1)
  })

  it.each([[1512, 663, 848, 32, 441], [1728, 771, 956, 32, 441], [2056, 918, 1138, 38, 476]])('anchors the wider panel to the camera on a %i pt built-in screen with an external primary', (screenWidth, left, right, height, width) => {
    builtIn.bounds = { ...builtIn.bounds, x: -screenWidth, width: screenWidth }
    builtIn.workArea = { ...builtIn.bounds }
    notch = { ...measured, left, right, height }; widget.visibilityChanged()
    const show = vi.spyOn(win, 'showInactive')
    send('widget:surface', { ...layout().pill, radius: 12, notch: true })
    expect(show).toHaveBeenCalledOnce()
    for (const x of [500, 3000, -500]) {
      state.cursor = { x, y: 400 }; widget.visibilityChanged()
      expect(win.getBounds().width).toBe(width)
      expect(layout().notch).toMatchObject({ x: 128, width: right - left, height })
      expect(win.getBounds().x + layout().notch!.x).toBe(builtIn.bounds.x + left)
      expect(widget.snapshot()).toMatchObject({ visible: true, bounds: { x: builtIn.bounds.x + left - 39, y: 120 } })
    }
    const frame = layout().bounds, expanded = { ...layout().open, radius: 28, notch: true }
    send('widget:surface', expanded)
    for (const [x, y, ignored] of [[1, 12, false], [-1, 12, true], [width - 1, 12, false], [width + 1, 12, true], [1, expanded.height - 1, true]] as const) {
      state.cursor = { x: frame.x + x, y: frame.y + y }; widget.visibilityChanged()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(ignored, { forward: true })
    }
  })

  it('uses the pill when the lid closes and restores the notch when it opens during the same recording', () => {
    state.displays = [primary, other]
    state.displayEvents.get('display-removed')!()
    expect(layout().notch).toBeUndefined() // the helper still has its old measurement
    expect(widget.snapshot()).toMatchObject({ visible: true, view: { meetingId: 'sample', elapsedMs: 97_000 }, workArea: primary.workArea })
    notch = null; widget.visibilityChanged()
    state.recording!({ t: 'paused', meetingId: 'sample', paused: true, at: Date.now() })
    expect(widget.snapshot().visible).toBe(false)
    state.displays.push(builtIn)
    state.displayEvents.get('display-added')!()
    expect(layout().notch).toBeUndefined()
    notch = measured; widget.visibilityChanged()
    expect(layout().notch?.height).toBe(32)
    expect(widget.snapshot()).toMatchObject({ visible: true, view: { meetingId: 'sample', paused: true, elapsedMs: 97_000 }, workArea: builtIn.workArea })
  })

  it('is on screen for the menu bar while paused; with the lid closed the pill stands in and hides while paused', async () => {
    send('widget:surface', { ...layout().pill, radius: 12, notch: true })
    state.recording!({ t: 'paused', meetingId: 'sample', paused: true, at: Date.now() })
    expect(widget.onScreen()).toBe(true)
    state.displays = [primary, other]; notch = null
    state.displayEvents.get('display-removed')!()
    expect(widget.onScreen()).toBe(false)
    state.displays.push(builtIn); notch = measured
    state.displayEvents.get('display-added')!()
    send('widget:surface', { ...layout().pill, radius: 12, notch: true })
    expect(widget.onScreen()).toBe(true)
    // finishing after stop keeps the notch, then it closes
    state.recording!({ t: 'paused', meetingId: 'sample', paused: false, at: Date.now() })
    let finish!: () => void
    state.finished.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    state.stop!({ id: 'sample' })
    onScreenChanged.mockClear()
    finish(); await Promise.resolve()
    expect(widget.onScreen()).toBe(false)
    expect(onScreenChanged).toHaveBeenCalledOnce()
  })

  it('follows the built-in screen when an external primary display disconnects and reconnects', () => {
    const cameraX = () => win.getBounds().x + layout().notch!.x
    state.displays = [display(1, 0, 0, 1728, 1117), other]
    state.displayEvents.get('display-removed')!()
    expect(cameraX()).toBe(measured.left)
    expect(win.getBounds().y).toBe(0)
    state.displays = [primary, builtIn, other]
    state.displayEvents.get('display-added')!()
    expect(cameraX()).toBe(builtIn.bounds.x + measured.left)
    expect(win.getBounds().y).toBe(builtIn.bounds.y)
    expect(widget.snapshot().view?.meetingId).toBe('sample')
  })

  it('shows the same panel when switching from Yogurt’s Space to another app’s Space', () => {
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    const frame = win.getBounds()
    foreground = true; widget.visibilityChanged()
    expect(widget.snapshot().visible).toBe(false)
    foreground = false; widget.visibilityChanged()
    expect(widget.snapshot()).toMatchObject({ visible: true, workArea: builtIn.workArea })
    expect(win.getBounds()).toEqual(frame)
  })

  it('stays out of Mission Control as the notch and as the pill, in the same window', () => {
    expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'status', 1)
    expect(win.hiddenInMissionControl).toBe(true)
    indicator = 'pill'; widget.visibilityChanged()
    expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'floating', 0)
    expect(win.hiddenInMissionControl).toBe(true)
    indicator = 'notch'; widget.visibilityChanged()
    expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'status', 1)
    expect(win.hiddenInMissionControl).toBe(true)
    expect(win.setHiddenInMissionControl).not.toHaveBeenCalledWith(false)
    expect(state.windows.at(-1)).toBe(win)
  })

  it('keeps the notch at the screen edge when a full-screen app hides and restores the menu bar', () => {
    expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'status', 1)
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, expect.objectContaining({ visibleOnFullScreen: true }))
    send('widget:surface', { ...layout().pill, radius: 12, notch: true })
    win.hide.mockClear()
    for (const menuHeight of [32, 0, 32]) {
      builtIn.workArea = { ...builtIn.bounds, y: builtIn.bounds.y + menuHeight, height: builtIn.bounds.height - menuHeight }
      state.displayEvents.get('display-metrics-changed')!()
      expect(win.getBounds().y).toBe(builtIn.bounds.y)
      expect(layout().notch?.height).toBe(measured.height)
      expect(widget.snapshot().visible).toBe(true)
    }
    expect(win.hide).not.toHaveBeenCalled()
  })

  it('keeps hit testing, mute, pause and finalization on the same recording', async () => {
    const shape = { ...layout().pill, radius: 12, notch: true }
    expect(shape.width).toBe(39 + 185 + 74)
    send('widget:surface', shape)
    expect(widget.snapshot().bounds?.width).toBe(shape.width)
    for (const [offset, ignored] of [[measured.left - 40, true], [measured.left - 38, false], [measured.right + 73, false], [measured.right + 75, true]] as const) {
      state.cursor = { x: builtIn.bounds.x + offset, y: builtIn.bounds.y + 8 }; widget.visibilityChanged()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(ignored, { forward: true })
    }
    state.recording!({ t: 'mic-state', meetingId: 'sample', state: 'off' })
    state.recording!({ t: 'paused', meetingId: 'sample', paused: true, at: Date.now() })
    vi.advanceTimersByTime(1000)
    expect(widget.snapshot()).toMatchObject({ visible: true, view: { meetingId: 'sample', paused: true, micState: 'off', elapsedMs: 97_000 } })
    expect(win.webContents.send).toHaveBeenCalledWith('widget:state', expect.objectContaining({ paused: true, meetingId: 'sample', micState: 'off' }))
    state.recording!({ t: 'paused', meetingId: 'sample', paused: false, at: Date.now() })
    let finish!: () => void
    state.finished.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    state.stop!({ id: 'sample' })
    expect(widget.snapshot()).toMatchObject({ visible: true, view: { kind: 'captured', elapsedMs: 97_000 } })
    finish(); await Promise.resolve()
    expect(widget.snapshot().visible).toBe(false)
    expect(win.dead).toBe(true)
  })
})
