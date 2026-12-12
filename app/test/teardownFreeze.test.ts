import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The recording pill's screenshot button asks main for the same freeze the shortcut starts (teardown:freeze).
const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => unknown>(),
  windows: [] as any[],
  meeting: null as null | { id: string; startedAt: number },
  shortcut: null as null | (() => void),
  sources: vi.fn(),
  order: [] as string[],
}))

vi.mock('electron', () => {
  class BrowserWindow {
    static getAllWindows() { return state.windows }
    url: string; opacity = 1; visible: boolean; dead = false
    webContents: any
    constructor(options: any & { url?: string }) {
      this.url = options.url ?? 'http://localhost/#teardown'
      this.visible = !!options.url
      const url = () => this.url
      this.webContents = Object.assign(new EventEmitter(), { send: vi.fn(), getURL: url, isLoading: () => false, focus: vi.fn() })
      state.windows.push(this)
    }
    getOpacity() { return this.opacity }
    setOpacity(o: number) { this.opacity = o; state.order.push(`opacity ${this.url.split('#')[1]} ${o}`) }
    isVisible() { return this.visible }
    isDestroyed() { return this.dead }
    destroy() { this.dead = true }
    hide() { this.visible = false }
    setBounds = vi.fn(); setAlwaysOnTop = vi.fn(); loadFile() { return Promise.resolve() }; loadURL() { return Promise.resolve() }
    on() {}
    showInactive() {} focus() {}
  }
  return {
    BrowserWindow,
    ipcMain: { on: state.handlers.set.bind(state.handlers), handle: state.handlers.set.bind(state.handlers) },
    globalShortcut: { register: (_k: string, fn: () => void) => { state.shortcut = fn; return true }, unregister: vi.fn() },
    desktopCapturer: { getSources: (...args: unknown[]) => { state.order.push('capture'); return state.sources(...args) } },
    nativeImage: {},
    Notification: class { static isSupported() { return false } show() {} },
    protocol: { handle: vi.fn() },
    screen: {
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
      getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 100, height: 50 }, scaleFactor: 2 }),
    },
  }
})
vi.mock('../src/main/windows', async () => {
  const { BrowserWindow } = await import('electron')
  return { newWindow: (options: any) => new BrowserWindow(options) }
})
vi.mock('../src/main/float', () => ({ floatOverFullScreen: () => {} }))
vi.mock('../src/main/paths', () => ({ isFake: () => false }))
vi.mock('../src/main/capture', () => ({ recordingElapsedMs: () => 1234 }))
vi.mock('../src/main/meeting', () => ({ activeMeeting: () => state.meeting, onMeetingStart: () => () => {}, onMeetingStop: () => () => {} }))

const thumbnail = { isEmpty: () => false, getSize: () => ({ width: 200, height: 100 }), toPNG: () => new Uint8Array([1, 2, 3]) }
const invoke = (sender: unknown) => Promise.resolve(state.handlers.get('teardown:freeze')!({ sender }))

let widget: any
beforeEach(async () => {
  vi.resetModules()
  state.handlers.clear(); state.windows.length = 0; state.order.length = 0; state.shortcut = null
  state.meeting = { id: 'm1', startedAt: 0 }
  state.sources.mockReset().mockResolvedValue([{ display_id: '1', thumbnail }])
  const { BrowserWindow } = await import('electron')
  widget = new (BrowserWindow as any)({ url: 'http://localhost/#widget' })
  const { hookTeardown } = await import('../src/main/teardown')
  hookTeardown({ store: {} as never, meetingDir: () => '/tmp/x' })
})
afterEach(() => { vi.restoreAllMocks() })

const overlay = () => state.windows.find(w => w.url.endsWith('#teardown'))

describe('the pill’s screenshot button (teardown:freeze)', () => {
  it('freezes the screen like the shortcut, with the pill itself made see-through before the capture', async () => {
    await expect(invoke(widget.webContents)).resolves.toBe(true)
    expect(state.order.slice(0, 2)).toEqual(['opacity widget 0', 'capture'])
    expect(overlay().webContents.send).toHaveBeenCalledWith('teardown:frame')
    // the frame is the one the overlay will draw: it belongs to the running meeting, at the press
    const frame = await state.handlers.get('teardown:frame')!({ sender: overlay().webContents }) as { meetingId: string; atMs: number }
    expect(frame).toMatchObject({ meetingId: 'm1', atMs: 1234 })
  })
  it('shares the shortcut’s freeze: one at a time, whichever started it', async () => {
    await expect(invoke(widget.webContents)).resolves.toBe(true)
    await expect(invoke(widget.webContents)).resolves.toBe(false)
    state.shortcut!()
    expect(state.sources).toHaveBeenCalledTimes(1)
  })
  it('does nothing without a running recording', async () => {
    state.meeting = null
    await expect(invoke(widget.webContents)).resolves.toBe(false)
    expect(state.sources).not.toHaveBeenCalled()
  })
  it('is refused from the freeze overlay itself', async () => {
    await expect(invoke(overlay().webContents)).resolves.toBe(false)
    expect(state.sources).not.toHaveBeenCalled()
  })
  it('is exposed to pages as window.yogurt.teardown.freeze', () => {
    const preload = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')
    expect(preload).toContain("freeze: () => ipcRenderer.invoke('teardown:freeze')")
  })
})
