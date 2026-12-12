import { PERMISSION_KINDS } from '../main/permissions'
import type { PermissionKind } from './types'

/**
 * What Yogurt can do on each computer, in one place, so main and the windows hide the same things.
 * A Mac has everything, as it always had. Windows and Linux turn features on here as each one gets its own helper.
 */
export type Capabilities = {
  /** a calendar: the agenda, linking a note to an event. The Mac's own (EventKit, its permission) or a calendar link */
  calendar: boolean
  /** the calendar comes from a pasted private calendar address (Windows and Linux: no system calendar to read) */
  calendarLink: boolean
  /** names of the people in a call, read through Accessibility, and that permission */
  callNames: boolean
  /**
   * the Mac's own permission prompts and the drawn System Settings guide. Windows and Linux ask nothing up front
   * (the mic, call audio and notifications need no prompt); a mic Windows blocks is told when recording starts
   */
  permissionPrompts: boolean
  /**
   * Music and Spotify pause while a meeting records (AppleScript through yogurt-mac). Windows and Linux have no
   * helper for it yet (their media sessions, MPRIS): nothing is paused there
   */
  mediaPause: boolean
  /**
   * the Mac App Store / TestFlight build (Electron's mas build, process.mas): sandboxed. Only what the sandbox can't do
   * is off: names in calls (it refuses Accessibility's server) and the updater (TestFlight updates the app).
   * build/mas/README.md has the list.
   */
  store: boolean
  /** typing with your voice into other apps. The store build pastes with the sandbox's own "post events" permission,
   * and copies (the person presses ⌘V) until it is allowed */
  dictation: boolean
  /** AI apps reaching the meetings through yogurt-mcp and its socket. The store build too: its socket is in the app group's folder */
  aiApps: boolean
  /** a copy of each meeting kept in a folder of the person's. The store build keeps the folder through a security-scoped bookmark */
  autoExport: boolean
}

export function capabilities(platform: string, store = false): Capabilities {
  const mac = platform === 'darwin'
  // Linux reads call names through AT-SPI, Windows through UI Automation (yogurt-system call-watch), the same WatchLine JSON as the Mac
  // the store build: reading other apps' windows (names in calls) isn't open to a sandboxed app: the sandbox refuses
  // Accessibility's server (mach-lookup com.apple.axserver, seen on 2026-12-12), so there is nothing to ask for
  return { calendar: true, calendarLink: !mac, callNames: !store && (mac || platform === 'linux' || platform === 'win32'), permissionPrompts: mac, mediaPause: mac,
    store, dictation: true, aiApps: true, autoExport: true }
}

/** Electron's Mac App Store build (process.mas); false in tests and on other builds */
export const storeBuild = (): boolean => typeof process !== 'undefined' && !!(process as { mas?: boolean }).mas

/** permission kinds Windows has a Settings page for (main/permissions.ts WINDOWS_SETTINGS has their links) */
const WINDOWS_PAGES: ReadonlySet<PermissionKind> = new Set(['mic', 'systemAudio', 'notifications'])
/** Whether a permission has a settings page to open here, so its row can offer Manage: every one on a Mac, the mic,
 * sound and notifications on Windows, none on Linux (#70: Manage on names from calls did nothing on Windows) */
export function settingsPage(platform: string, kind: PermissionKind): boolean {
  return platform === 'darwin' || (platform === 'win32' && WINDOWS_PAGES.has(kind))
}

/** The computer Yogurt runs on. Only fake mode may pretend to be another one (YOGURT_FAKE_PLATFORM), so Mac tests can try the others' screens. */
export function platformOf(real: string, env: Record<string, string | undefined>): string {
  const fake = env.YOGURT_FAKE === '1' ? env.YOGURT_FAKE_PLATFORM : undefined
  return fake === 'darwin' || fake === 'win32' || fake === 'linux' ? fake : real
}

export type HelperKind = 'system' | 'audio' | 'mcp' | 'whisper' | 'parakeet'
/** The helper programs in resources/bin. The Mac's system helper is yogurt-mac; on Windows and Linux it is yogurt-system. */
export function helperFile(kind: HelperKind, platform: string): string {
  const base = { system: platform === 'darwin' ? 'yogurt-mac' : 'yogurt-system', audio: 'yogurt-audio', mcp: 'yogurt-mcp', whisper: 'whisper-server', parakeet: 'parakeet-server' }[kind]
  return platform === 'win32' ? `${base}.exe` : base
}

/** Which helper lists the mics: yogurt-mac on a Mac; on Windows and Linux the recorder itself (yogurt-audio mic-devices, same JSON) */
export const micListHelper = (platform: string): HelperKind => (platform === 'darwin' ? 'system' : 'audio')

/** The permissions this computer has: no calendar or names from calls means those are never asked for */
export function supportedKinds(c: Capabilities): PermissionKind[] {
  // a calendar link is no permission: it lives in Settings' calendars and the first run's calendar screen
  // Screen Recording only asks on a Mac; elsewhere the freeze needs nothing, so there is no row for it
  return PERMISSION_KINDS.filter((k) => (k !== 'calendar' || (c.calendar && !c.calendarLink)) && (k !== 'accessibility' || c.callNames) && (k !== 'screen' || c.permissionPrompts))
}

/** keys a Mac shortcut means something else on Windows and Linux (⌃⌘ is no pair there; full screen is F11) */
const PC_KEYS: Record<string, string> = { '⌃⌘S': 'Ctrl+Shift+S', '⌃⌘A': 'Ctrl+Shift+A', '⌃⌘F': 'F11', '⌥⇧⌘V': 'Ctrl+Shift+V' }
/** A shortcut written the Mac's way (⌘K, ⇧⌘C) as this computer writes it: the same on a Mac, Ctrl+K and Ctrl+Shift+C elsewhere */
export function shortcutLabel(mac: string, platform: string): string {
  if (platform === 'darwin') return mac
  if (PC_KEYS[mac]) return PC_KEYS[mac]
  const key = mac.replace(/[⌃⇧⌥⌘]/g, '')
  if (key === mac) return mac
  const mods = [mac.includes('⌘') || mac.includes('⌃') ? 'Ctrl' : '', mac.includes('⇧') ? 'Shift' : '', mac.includes('⌥') ? 'Alt' : ''].filter(Boolean)
  return [...mods, key].join('+')
}

/** The key held for commands (⌘K): ⌘ on a Mac, Ctrl on Windows and Linux (without the Windows key, which the system keeps) */
export const commandKey = (e: { metaKey: boolean; ctrlKey: boolean }, platform: string): boolean =>
  platform === 'darwin' ? e.metaKey : e.ctrlKey && !e.metaKey

/** One sentence's words on each computer: a Mac's as they always were; Windows and Linux share one (other) or have their own */
export type OsWords = { mac: string } & ({ other: string } | { windows: string; linux: string })
export function forOs(w: OsWords, platform: string): string {
  if (platform === 'darwin') return w.mac
  if ('other' in w) return w.other
  return platform === 'win32' ? w.windows : w.linux
}
