import type { Helper } from './calendar'
import { storeAudioAccess } from './storeCallAudio'

/**
 * What Yogurt may use. unknown: not asked yet. restricted: the Mac is managed by an organisation, which decides.
 * asked: notifications only, allowed quietly or without banners; check System Settings.
 */
export type Access = 'granted' | 'denied' | 'unknown' | 'restricted' | 'asked'
/**
 * accessibility: optional, for names from calls (callNames): who is talking in Zoom, Meet and Teams.
 * screen: optional, the full Screen Recording permission, for freezing the screen to mark it up during a recording
 * (Teardown). Never asked in the first run or Finish setup: only from Settings, or the first time the freeze is used.
 */
export type PermissionKind = 'mic' | 'systemAudio' | 'calendar' | 'notifications' | 'accessibility' | 'screen'
export type PermissionStatus = Record<PermissionKind, Access>
export const PERMISSION_KINDS: PermissionKind[] = ['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility', 'screen']

/** The pane of System Settings where each one is turned on */
export const SETTINGS_URL: Record<PermissionKind, string> = {
  mic: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  // "Screen & System Audio Recording": the audio-only list sits at its bottom
  systemAudio: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  calendar: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  // the same pane as call audio: full screen recording is its upper list
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
}

/** Input Monitoring: the Mac App Store build watches Fn and Escape with listen-only taps, which need it */
export const INPUT_MONITORING_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'

/**
 * yogurt-mac permissions says: mic as AVFoundation names it (authorized, denied, restricted, notDetermined),
 * systemAudio as TCC's preflight number (0 allowed, 1 denied, 2 not asked), calendar as the helper's calendar-status,
 * accessibility as true or false only (the Mac never says whether it was asked: axAsked, Yogurt's own memory, tells).
 */
export function parseStatus(raw: unknown, o: { axAsked?: boolean } = {}): Omit<PermissionStatus, 'notifications' | 'screen'> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const mic: Access = r.mic === 'authorized' ? 'granted' : r.mic === 'denied' ? 'denied' : r.mic === 'restricted' ? 'restricted' : 'unknown'
  const systemAudio: Access = r.systemAudio === 0 ? 'granted' : r.systemAudio === 1 ? 'denied' : 'unknown'
  const calendar: Access = r.calendar === 'granted' ? 'granted' : r.calendar === 'denied' ? 'denied' : r.calendar === 'restricted' ? 'restricted' : 'unknown'
  const accessibility: Access = r.accessibility === true ? 'granted' : r.accessibility === false && o.axAsked ? 'denied' : 'unknown'
  return { mic, systemAudio, calendar, accessibility }
}

/**
 * Screen Recording as Electron's getMediaAccessStatus('screen') says it. The Mac answers only yes or no (CGPreflight),
 * so like Accessibility a no before Yogurt ever asked is unknown (the prompt can still show), after asking it is off.
 */
export function screenAccess(raw: unknown, asked: boolean): Access {
  if (raw === 'granted') return 'granted'
  if (raw === 'restricted') return 'restricted'
  if (raw === 'not-determined') return 'unknown'
  return raw === 'denied' && asked ? 'denied' : 'unknown'
}

/** Windows' own pages for these (Linux has none): a mic blocked under Privacy & security is turned on there */
export const WINDOWS_SETTINGS: Partial<Record<PermissionKind, string>> = { mic: 'ms-settings:privacy-microphone', systemAudio: 'ms-settings:sound', notifications: 'ms-settings:notifications' }

const ASK: Record<Exclude<PermissionKind, 'notifications' | 'screen'>, string> = { mic: 'mic-auth', systemAudio: 'audio-auth', calendar: 'calendar-auth', accessibility: 'ax-auth' }

/**
 * Reads and asks for what Yogurt needs. Notifications use the app's in-process macOS bridge; other prompts use the helper.
 * A helper that fails reads as unknown.
 */
export function createPermissions(d: { helper: Helper; notifications(): Access | Promise<Access>; askNotifications(): Promise<Access>; open(url: string): void
  /** Accessibility was asked for once already (the Mac's prompt only shows the first time) */
  axAsked?: () => boolean; setAxAsked?: () => void
  /** the computer (default a Mac); Windows and Linux ask nothing (see offMac) */
  platform?: string
  /** Windows: the last recording said the mic is blocked (the recorder's no-mic) */
  micBlocked?: () => boolean
  /** Screen Recording: getMediaAccessStatus('screen'); without it the screen reads as unknown */
  screen?: () => unknown
  /** makes the Mac show its Screen Recording prompt (once) and list Yogurt in System Settings */
  askScreen?: () => Promise<unknown>
  /** Screen Recording was asked for once already (the Mac never says whether it was) */
  screenAsked?: () => boolean; setScreenAsked?: () => void
  /**
   * the Mac App Store build: no private TCC, so call audio is asked for by starting a tap (yogurt-audio audio-auth) and
   * its answer can't be read: asked once, it says asked ("Check in Settings"); granted once a recording's call side
   * carried sound (audioHeard); never denied, since a turned-down tap only hears silence (storeCallAudio.ts)
   */
  store?: { askAudio(): Promise<unknown>; audioAsked(): boolean; setAudioAsked(): void; audioHeard?(): boolean } }) {
  if (d.platform && d.platform !== 'darwin') return offMac(d.platform, d.open, d.micBlocked)
  const status = async (): Promise<PermissionStatus> => {
    let raw: unknown = null
    try { raw = await d.helper(['permissions']) } catch { /* no helper: nothing known */ }
    const parsed = parseStatus(raw, { axAsked: d.axAsked?.() })
    if (d.store) parsed.systemAudio = storeAudioAccess({ asked: d.store.audioAsked(), heard: !!d.store.audioHeard?.() })
    return { ...parsed, notifications: await d.notifications(), screen: readScreen() }
  }
  const readScreen = (): Access => { try { return screenAccess(d.screen?.(), !!d.screenAsked?.()) } catch { return 'unknown' } }
  const askScreen = async () => {
    d.setScreenAsked?.()
    try { await d.askScreen?.() } catch { /* still listed in System Settings, or Settings is still useful */ }
  }
  return {
    status,
    async request(kind: PermissionKind): Promise<Access> {
      if (kind === 'notifications') return d.askNotifications().catch(() => 'unknown' as const)
      if (kind === 'screen') { await askScreen(); return readScreen() }
      if (kind === 'systemAudio' && d.store) {
        d.store.setAudioAsked()
        try { await d.store.askAudio() } catch { /* System Settings still lists it */ }
        return storeAudioAccess({ asked: true, heard: !!d.store.audioHeard?.() })
      }
      try { await d.helper([ASK[kind]]) } catch { return 'unknown' }
      if (kind === 'accessibility') d.setAxAsked?.()
      return (await status())[kind]
    },
    async openSettings(kind: PermissionKind) {
      if (kind === 'accessibility') {
        // A saved "asked" flag may belong to a prior app identity; register this one before showing its pane.
        try { await d.helper(['ax-auth']); d.setAxAsked?.() } catch { /* Settings is still useful if the helper fails. */ }
      }
      // Asking first puts Yogurt in the Screen Recording list, so the person turns it on instead of finding it with +.
      if (kind === 'screen' && readScreen() !== 'granted') await askScreen()
      d.open(SETTINGS_URL[kind])
    },
  }
}
export type Permissions = ReturnType<typeof createPermissions>

/**
 * Windows and Linux have no prompts to ask with: the mic, call audio and notifications are simply on. Windows can still
 * block desktop apps from the mic; the recorder finds that out when it starts (no-mic), and the mic reads as off until a
 * recording hears it again. Its Settings page opens from the hint. Calendar doesn't exist there; Linux reads call names
 * through AT-SPI and Windows through UI Automation, neither of which asks, so Accessibility is granted on both.
 * Screen capture asks nothing on either, so the freeze simply works.
 */
function offMac(platform: string, open: (url: string) => void, micBlocked?: () => boolean) {
  const status = async (): Promise<PermissionStatus> =>
    ({ mic: platform === 'win32' && micBlocked?.() ? 'denied' : 'granted', systemAudio: 'granted', calendar: 'unknown', notifications: 'granted', accessibility: 'granted', screen: 'granted' })
  return {
    status,
    async request(kind: PermissionKind): Promise<Access> { return (await status())[kind] },
    async openSettings(kind: PermissionKind) {
      const url = platform === 'win32' ? WINDOWS_SETTINGS[kind] : undefined
      if (url) open(url)
    },
  }
}

/**
 * What the freeze shortcut does about Screen Recording before it captures:
 *   granted   capture now
 *   asked     the Mac's prompt was just shown (first use); don't capture, the prompt says what to do
 *   settings  it was turned off before: System Settings is now open at Screen Recording; don't capture
 *   blocked   an organisation manages this Mac and decides; don't capture
 */
export type ScreenReady = 'granted' | 'asked' | 'settings' | 'blocked'
export async function screenForFreeze(p: Pick<Permissions, 'status' | 'request' | 'openSettings'>): Promise<ScreenReady> {
  let now: Access
  try { now = (await p.status()).screen } catch { now = 'unknown' }
  if (now === 'granted') return 'granted'
  if (now === 'restricted') return 'blocked'
  if (now === 'unknown') {
    const after = await p.request('screen').catch(() => 'unknown' as const)
    return after === 'granted' ? 'granted' : 'asked'
  }
  await p.openSettings('screen')
  return 'settings'
}
