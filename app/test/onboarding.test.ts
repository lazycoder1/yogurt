import { describe, expect, it } from 'vitest'
import { bootHoldMs, BOOT, firstRunPlan, isEssential, missing, nudge, screensOf, viaSystemSettings, welcomedPlan } from '../src/shared/onboarding'
import { capabilities, supportedKinds } from '../src/shared/platform'
import type { PermissionStatus } from '../src/shared/types'

const all = (a: PermissionStatus[keyof PermissionStatus]): PermissionStatus => ({ mic: a, systemAudio: a, calendar: a, notifications: a, accessibility: a, screen: a })

describe('first run', () => {
  it('offers Granola once on a used computer, even if all permissions are already granted', () => {
    const base = { ask: true, welcomed: false, introSeen: true, teardownSeen: true, status: all('granted'), granola: true }
    expect(firstRunPlan(base)).toEqual({ intro: false, steps: [], granola: true })
    expect(firstRunPlan({ ...base, welcomed: true }).granola).toBeUndefined()
    expect(firstRunPlan({ ...base, granola: false }).granola).toBeUndefined()
  })
  it('a new Mac: the intro, then one step per permission, in order, and no open-at-login step', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all('unknown') })
    expect(plan.intro).toBe(true)
    expect(plan.steps.map((s) => s.kind)).toEqual(['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility', 'screen'])
    expect(plan.teardown).toBe(true)
    expect(plan.steps.every((s) => s.status === 'unknown')).toBe(true)
  })
  it('skips what is on, asked already or decided by an organisation; denied ones stay (System Settings)', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: { mic: 'granted', systemAudio: 'denied', calendar: 'restricted', notifications: 'asked', accessibility: 'unknown', screen: 'unknown' } })
    expect(plan.steps).toEqual([{ kind: 'systemAudio', status: 'denied' }, { kind: 'accessibility', status: 'unknown' }, { kind: 'screen', status: 'unknown' }])
  })
  it('nothing after it was shown once, or when this run may not ask', () => {
    expect(firstRunPlan({ ask: true, welcomed: true, introSeen: true, teardownSeen: true, status: all('unknown') })).toEqual({ intro: false, steps: [] })
    expect(firstRunPlan({ ask: false, welcomed: false, introSeen: false, status: all('unknown') })).toEqual({ intro: false, steps: [] })
  })
  it('someone set up before Teardown existed sees only its screen, once, and is asked nothing again', () => {
    const before = firstRunPlan({ ask: true, welcomed: true, introSeen: true, status: all('unknown') })
    expect(before).toEqual({ intro: false, steps: [], teardown: true })
    expect(welcomedPlan(false)).toEqual(before)
    expect(firstRunPlan({ ask: true, welcomed: true, introSeen: true, teardownSeen: true, status: all('unknown') })).toEqual(welcomedPlan(true))
    expect(welcomedPlan(true)).toEqual({ intro: false, steps: [] })
  })
  it('the Teardown screen comes once in the first run, even if the app reopens before setup ends', () => {
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: all('granted') })).toEqual({ intro: false, steps: [], teardown: true })
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, teardownSeen: true, status: all('granted') })).toEqual({ intro: false, steps: [] })
  })
  it('the intro once: reopened halfway through (say, after a restart for a permission), it goes on with the permissions', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('unknown'), mic: 'granted' } })
    expect(plan.intro).toBe(false)
    expect(plan.steps[0].kind).toBe('systemAudio')
  })
})

describe('first-run screens', () => {
  it('the mic and call audio share one screen (both hear the call); the rest get one each, in order', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all('unknown') })
    expect(screensOf(plan.steps).map((s) => [s.id, s.steps.map((x) => x.kind)])).toEqual([
      ['record', ['mic', 'systemAudio']], ['freeze', ['screen']], ['calendar', ['calendar']], ['notifications', ['notifications']], ['accessibility', ['accessibility']],
    ])
  })
  it('a screen with nothing left to ask is left out; one with half of it left asks only that half', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: { ...all('granted'), systemAudio: 'denied', accessibility: 'unknown' } })
    const screens = screensOf(plan.steps)
    expect(screens.map((s) => s.id)).toEqual(['record', 'accessibility'])
    // Screen Recording on already: no freeze screen
    expect(screens[0].kinds).toEqual(['mic', 'systemAudio'])
    expect(screens[0].steps).toEqual([{ kind: 'systemAudio', status: 'denied' }])
  })
})

describe('what is essential', () => {
  it('recording needs the mic and the call audio, the freeze needs Screen Recording; the rest makes it better', () => {
    expect(['mic', 'systemAudio', 'screen'].every((k) => isEssential(k as never))).toBe(true)
    expect(['calendar', 'notifications', 'accessibility'].some((k) => isEssential(k as never))).toBe(false)
  })
  it('only System Settings can turn on Accessibility, or anything turned off before', () => {
    expect(viaSystemSettings('accessibility', 'unknown')).toBe(true)
    expect(viaSystemSettings('mic', 'denied')).toBe(true)
    expect(viaSystemSettings('mic', 'unknown')).toBe(false)
    expect(viaSystemSettings('systemAudio', 'unknown')).toBe(false)
  })
})

describe('the Finish setup nudge', () => {
  it('lists what is still off, essential first, never what is on, asked or managed', () => {
    const st: PermissionStatus = { mic: 'granted', systemAudio: 'unknown', calendar: 'denied', notifications: 'asked', accessibility: 'unknown', screen: 'unknown' }
    expect(missing(st)).toEqual([
      { kind: 'systemAudio', status: 'unknown', essential: true },
      { kind: 'screen', status: 'unknown', essential: true },
      { kind: 'accessibility', status: 'unknown', essential: false },
    ])
    expect(missing({ ...all('granted'), calendar: 'restricted' })).toEqual([])
  })
  it('the essential ones before the optional ones, whatever their order in Settings', () => {
    expect(missing({ ...all('granted'), notifications: 'unknown', mic: 'denied' }).map((m) => m.kind)).toEqual(['mic', 'notifications'])
  })
  it('hides when only Calendar is missing, including after an older dismissal', () => {
    for (const calendar of ['unknown', 'denied'] as const) {
      const st = { ...all('granted'), calendar }
      expect(missing(st)).toEqual([])
      expect(nudge(st, [])).toEqual([])
      expect(nudge(st, ['calendar'])).toEqual([])
    }
    expect(missing(all('unknown')).map(m => m.kind)).toEqual(['mic', 'systemAudio', 'screen', 'notifications', 'accessibility'])
  })
  it('Screen Recording, when off, is listed with the essential ones, and can be put away like them', () => {
    const st: PermissionStatus = { ...all('granted'), screen: 'unknown', notifications: 'unknown' }
    expect(missing(st)).toEqual([{ kind: 'screen', status: 'unknown', essential: true }, { kind: 'notifications', status: 'unknown', essential: false }])
    expect(nudge(st, ['screen', 'notifications'])).toEqual([])
  })
  it('a skipped freeze screen leaves the rest of the run as it was', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: true, teardownSeen: true, status: { ...all('granted'), screen: 'unknown', accessibility: 'unknown' } })
    expect(screensOf(plan.steps).map((s) => s.id)).toEqual(['freeze', 'accessibility'])
  })
  it('stays away once dismissed, and comes back only when something new is missing', () => {
    const st: PermissionStatus = { ...all('granted'), calendar: 'unknown', accessibility: 'unknown' }
    expect(nudge(st, []).map((m) => m.kind)).toEqual(['accessibility'])
    expect(nudge(st, ['calendar', 'accessibility'])).toEqual([])
    // the mic was turned off later: everything missing is listed again
    expect(nudge({ ...st, mic: 'denied' }, ['calendar', 'accessibility']).map((m) => m.kind)).toEqual(['mic', 'accessibility'])
    expect(nudge(all('granted'), [])).toEqual([])
  })
})

describe('the launch screen', () => {
  it('never shows for a quick start', () => {
    expect(bootHoldMs(0)).toBe(0)
    expect(bootHoldMs(BOOT.showAfterMs - 1)).toBe(0)
  })
  it('once shown, stays long enough to be seen, then goes as soon as the app is ready', () => {
    expect(bootHoldMs(BOOT.showAfterMs)).toBe(BOOT.minShownMs)
    expect(bootHoldMs(BOOT.showAfterMs + 200)).toBe(BOOT.minShownMs - 200)
    expect(bootHoldMs(BOOT.showAfterMs + BOOT.minShownMs + 500)).toBe(0)
  })
})

describe('a computer without a calendar (Windows)', () => {
  const kinds = supportedKinds(capabilities('win32'))
  it('the first run never asks for it, nor for names from calls (UI Automation needs no permission, so it reads as on)', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: { ...all('unknown'), accessibility: 'granted' }, kinds })
    expect(screensOf(plan.steps).map((s) => s.id)).toEqual(['record', 'notifications'])
  })
  it('Finish setup leaves it out of the list', () => {
    const st: PermissionStatus = { ...all('granted'), calendar: 'unknown' }
    expect(missing(st, kinds)).toEqual([])
    expect(nudge(st, [], kinds)).toEqual([])
  })
  it('a Mac is unchanged: its own list is the default', () => {
    const st: PermissionStatus = { ...all('granted'), accessibility: 'unknown' }
    expect(missing(st, supportedKinds(capabilities('darwin'))).map((m) => m.kind)).toEqual(['accessibility'])
    expect(missing(st, supportedKinds(capabilities('darwin')))).toEqual(missing(st))
  })
})

describe('a Linux computer with names from calls', () => {
  const kinds = supportedKinds(capabilities('linux'))
  it('asks for Accessibility too, and Finish setup completes once it is on', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all('unknown'), kinds })
    expect(screensOf(plan.steps).map((s) => s.id)).toEqual(['record', 'notifications', 'accessibility'])
    // AT-SPI asks nothing, so the permission reads granted without a prompt
    expect(missing({ ...all('granted'), calendar: 'unknown' }, kinds)).toEqual([])
  })
})


describe('the first run on Windows and Linux: a calendar link step, the same form as Settings', () => {
  const kinds = ['mic', 'systemAudio', 'notifications', 'accessibility'] as const
  it('asks for a calendar link when none is connected, as the calendar screen', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('granted'), calendar: 'unknown' }, kinds, calendarLink: { linked: false } })
    expect(screensOf(plan.steps).map((s) => s.id)).toEqual(['calendar'])
  })
  it('a connected link (or a Mac, which asks for its own calendar) adds no link step', () => {
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: all('granted'), kinds, calendarLink: { linked: true } }).steps).toEqual([])
    expect(screensOf(firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('granted'), calendar: 'unknown' } }).steps).map((s) => s.id)).toEqual(['calendar'])
  })
})
