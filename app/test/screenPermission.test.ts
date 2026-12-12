import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createPermissions, PERMISSION_KINDS, screenAccess, screenForFreeze, SETTINGS_URL, type Access, type PermissionStatus } from '../src/main/permissions'
import { firstRunPlan, isEssential, missing, nudge, screensOf, FINISH_SETUP_KINDS } from '../src/shared/onboarding'
import { capabilities, supportedKinds } from '../src/shared/platform'
import { PermissionRow } from '../src/renderer/src/components/PermissionRow'
import { permissionCopy } from '../src/renderer/src/permissionCopy'

/** A Mac whose Screen Recording answers like CGPreflight: only granted or denied, whether or not it was ever asked */
function mac(o: { screen: string; afterAsk?: string; asked?: boolean }) {
  let raw = o.screen, asked = !!o.asked
  const opened: string[] = [], calls: string[] = []
  const p = createPermissions({
    helper: async () => ({}), notifications: () => 'unknown', askNotifications: async () => 'unknown', open: (u) => opened.push(u),
    screen: () => raw,
    askScreen: async () => { calls.push('ask'); if (o.afterAsk) raw = o.afterAsk },
    screenAsked: () => asked, setScreenAsked: () => { asked = true },
  })
  return { p, opened, calls, asked: () => asked }
}

describe('Screen Recording status', () => {
  it('the Mac says only yes or no, so a no before Yogurt asked is unknown and after it is off', () => {
    expect(screenAccess('granted', false)).toBe('granted')
    expect(screenAccess('denied', false)).toBe('unknown')
    expect(screenAccess('denied', true)).toBe('denied')
    expect(screenAccess('restricted', true)).toBe('restricted')
    expect(screenAccess('not-determined', true)).toBe('unknown')
    expect(screenAccess(undefined, false)).toBe('unknown')
    expect(screenAccess('unknown', true)).toBe('unknown')
  })
  it('is one of the permission kinds, opening the Screen & System Audio Recording pane', () => {
    expect(PERMISSION_KINDS).toContain('screen')
    expect(SETTINGS_URL.screen).toMatch(/Privacy_ScreenCapture$/)
  })
  it('reads as unknown when nothing can read it, never as an error', async () => {
    const p = createPermissions({ helper: async () => ({}), notifications: () => 'unknown', askNotifications: async () => 'unknown', open: () => {}, screen: () => { throw new Error('gone') } })
    expect((await p.status()).screen).toBe('unknown')
  })
})

describe('asking for Screen Recording', () => {
  it('asks once, remembers it asked, and gives back the new status', async () => {
    const m = mac({ screen: 'denied', afterAsk: 'granted' })
    expect((await m.p.status()).screen).toBe('unknown')
    expect(await m.p.request('screen')).toBe('granted')
    expect(m.calls).toEqual(['ask'])
    expect(m.asked()).toBe(true)
  })
  it('a prompt still up (or a no) reads as off afterwards, so the row offers System Settings', async () => {
    const m = mac({ screen: 'denied' })
    expect(await m.p.request('screen')).toBe('denied')
  })
  it('a failing ask still counts as asked and never throws', async () => {
    let asked = false
    const p = createPermissions({ helper: async () => ({}), notifications: () => 'unknown', askNotifications: async () => 'unknown', open: () => {},
      screen: () => 'denied', askScreen: async () => { throw new Error('no') }, screenAsked: () => asked, setScreenAsked: () => { asked = true } })
    expect(await p.request('screen')).toBe('denied')
  })
  it('opening System Settings first lists Yogurt there, unless it is already on', async () => {
    const off = mac({ screen: 'denied', asked: true })
    await off.p.openSettings('screen')
    expect(off.calls).toEqual(['ask'])
    expect(off.opened).toEqual([SETTINGS_URL.screen])
    const on = mac({ screen: 'granted', asked: true })
    await on.p.openSettings('screen')
    expect(on.calls).toEqual([])
    expect(on.opened).toEqual([SETTINGS_URL.screen])
  })
  it('Windows and Linux ask nothing: the freeze simply works there', async () => {
    for (const platform of ['win32', 'linux']) {
      const p = createPermissions({ helper: async () => ({}), notifications: () => 'unknown', askNotifications: async () => 'unknown', open: () => {}, platform })
      expect((await p.status()).screen).toBe('granted')
      expect(await p.request('screen')).toBe('granted')
    }
  })
})

describe('screenForFreeze: what the freeze shortcut does first', () => {
  it('captures straight away when on', async () => {
    const m = mac({ screen: 'granted' })
    expect(await screenForFreeze(m.p)).toBe('granted')
    expect(m.calls).toEqual([])
    expect(m.opened).toEqual([])
  })
  it('first use: shows the Mac prompt and does not capture', async () => {
    const m = mac({ screen: 'denied' })
    expect(await screenForFreeze(m.p)).toBe('asked')
    expect(m.calls).toEqual(['ask'])
    expect(m.opened).toEqual([])
  })
  it('first use, allowed at once: captures', async () => {
    expect(await screenForFreeze(mac({ screen: 'denied', afterAsk: 'granted' }).p)).toBe('granted')
  })
  it('turned off before: opens System Settings at Screen Recording, no second prompt', async () => {
    const m = mac({ screen: 'denied', asked: true })
    expect(await screenForFreeze(m.p)).toBe('settings')
    expect(m.opened).toEqual([SETTINGS_URL.screen])
  })
  it('a managed Mac: nothing to ask or open', async () => {
    const m = mac({ screen: 'restricted' })
    expect(await screenForFreeze(m.p)).toBe('blocked')
    expect(m.calls).toEqual([])
    expect(m.opened).toEqual([])
  })
  it('a status read that fails is treated as not asked yet', async () => {
    let asked = 0
    const p = { status: async (): Promise<PermissionStatus> => { throw new Error('x') }, request: async (): Promise<Access> => { asked++; return 'denied' }, openSettings: async () => {} }
    expect(await screenForFreeze(p)).toBe('asked')
    expect(asked).toBe(1)
  })
})

describe('Screen Recording is essential and asked up front, with the freeze as the fallback', () => {
  const all = (a: Access): PermissionStatus => ({ mic: a, systemAudio: a, calendar: a, notifications: a, accessibility: a, screen: a })
  it('is a first-run step on its own screen, right after the mic and the call audio', () => {
    for (const a of ['unknown', 'denied'] as const) {
      const steps = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all(a) }).steps
      expect(steps).toContainEqual({ kind: 'screen', status: a })
      expect(screensOf(steps).map((x) => x.id).slice(0, 2)).toEqual(['record', 'freeze'])
    }
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, teardownSeen: true, status: { ...all('granted'), screen: 'unknown' } }).steps).toEqual([{ kind: 'screen', status: 'unknown' }])
  })
  it('is essential in Finish setup, listed with the mic and the call audio', () => {
    expect(isEssential('screen')).toBe(true)
    expect(FINISH_SETUP_KINDS).toContain('screen')
    expect(missing({ ...all('granted'), screen: 'denied' })).toEqual([{ kind: 'screen', status: 'denied', essential: true }])
    expect(nudge({ ...all('granted'), screen: 'unknown' }, ['screen'])).toEqual([])
  })
  it('still asks on the first freeze for anyone who put it off', async () => {
    const m = mac({ screen: 'denied', afterAsk: 'granted' })
    expect(await screenForFreeze(m.p)).toBe('granted')
    expect(m.calls).toEqual(['ask'])
  })
  it('has a Settings row only on a Mac', () => {
    expect(supportedKinds(capabilities('darwin'))).toContain('screen')
    expect(supportedKinds(capabilities('win32'))).not.toContain('screen')
    expect(supportedKinds(capabilities('linux'))).not.toContain('screen')
  })
})

describe('the Settings row', () => {
  const row = (status: Access) => renderToStaticMarkup(createElement(PermissionRow, { kind: 'screen', status, onAsk() {} }))
  it('says what it is for, and that only a freeze takes a picture', () => {
    const c = permissionCopy('screen')
    expect(c.reason).not.toMatch(/optional/i)
    expect(c.reason).toContain('mark it up')
    expect(c.reason).toContain('only when you freeze it')
    expect(row('unknown')).toContain('Screen freeze')
  })
  it('not asked yet: Turn on asks (the Mac prompt); turned off: Turn on opens System Settings; on: Manage', () => {
    expect(row('unknown')).toContain('permission-ask')
    expect(row('unknown')).toContain('Turn on')
    expect(row('denied')).toContain('permission-open')
    expect(row('denied')).toContain('Turn on')
    expect(row('granted')).toContain('>On<')
    expect(row('granted')).toContain('Manage')
  })
})
