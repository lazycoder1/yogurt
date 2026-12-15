import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { canRecordWith, hearsSound, storeAudioAccess, warnsMissing, watchCallAudio } from '../src/main/storeCallAudio'
import type { Access } from '../src/main/permissions'

// The store build can't read System Audio Recording's answer; a sandboxed probe showed a refused tap and an idle one
// both deliver exact zeros with no error, so only sound proves it is on (storeCallAudio.ts)
describe('call audio in the App Store build', () => {
  it('is granted once heard, asked once asked, unknown before, and never denied', () => {
    expect(storeAudioAccess({ asked: false, heard: false })).toBe('unknown')
    expect(storeAudioAccess({ asked: true, heard: false })).toBe('asked')
    expect(storeAudioAccess({ asked: true, heard: true })).toBe('granted')
    expect(storeAudioAccess({ asked: false, heard: true })).toBe('granted')
  })
  it('counts any sample off zero as sound, and exact zeros (refused, or nothing playing) as none', () => {
    expect(hearsSound(new Float32Array(480))).toBe(false)
    expect(hearsSound(new Float32Array(0))).toBe(false)
    const quiet = new Float32Array(480); quiet[300] = -0.0001
    expect(hearsSound(quiet)).toBe(true)
  })
  it('never says it can\'t hear the call on a status it can\'t know: unknown and asked stay quiet', () => {
    for (const a of ['unknown', 'asked', 'granted', 'restricted'] as Access[]) expect(warnsMissing('systemAudio', a, true)).toBe(false)
    expect(warnsMissing('systemAudio', 'denied', true)).toBe(true)
    // the mic still reads its real answer in the store build
    expect(warnsMissing('mic', 'unknown', true)).toBe(true)
    expect(warnsMissing('mic', 'granted', true)).toBe(false)
  })
  it('outside the store build, anything but granted is missing, as before', () => {
    for (const a of ['unknown', 'asked', 'denied', 'restricted'] as Access[]) expect(warnsMissing('systemAudio', a, false)).toBe(true)
    expect(warnsMissing('systemAudio', 'granted', false)).toBe(false)
  })
  it('starts a recording before a call unless call audio is known to be off', () => {
    expect(canRecordWith({ mic: 'granted', systemAudio: 'asked' }, true)).toBe(true)
    expect(canRecordWith({ mic: 'granted', systemAudio: 'unknown' }, true)).toBe(true)
    expect(canRecordWith({ mic: 'granted', systemAudio: 'denied' }, true)).toBe(false)
    expect(canRecordWith({ mic: 'denied', systemAudio: 'granted' }, true)).toBe(false)
    expect(canRecordWith({ mic: 'granted', systemAudio: 'asked' }, false)).toBe(false)
    expect(canRecordWith({ mic: 'granted', systemAudio: 'granted' }, false)).toBe(true)
  })
  it('notes it once, on the first call-side frame with sound; the mic side and silence never count', () => {
    const c = new EventEmitter()
    let heard = 0
    watchCallAudio(c, () => { heard++ })
    const loud = new Float32Array(160); loud[0] = 0.2
    c.emit('pcm', 'me', 0, loud)
    c.emit('pcm', 'them', 0, new Float32Array(160))
    expect(heard).toBe(0)
    c.emit('pcm', 'them', 10, loud)
    c.emit('pcm', 'them', 20, loud)
    expect(heard).toBe(1)
    expect(c.listenerCount('pcm')).toBe(0)
  })
  it('stops watching when told to', () => {
    const c = new EventEmitter()
    let heard = 0
    const stop = watchCallAudio(c, () => { heard++ })
    stop()
    const loud = new Float32Array(160); loud[0] = 0.2
    c.emit('pcm', 'them', 0, loud)
    expect(heard).toBe(0)
  })
})
