import type { Access, PermissionStatus } from './permissions'

/*
 * Call audio in the Mac App Store build. Without the private TCC call it can't read System Audio Recording's answer,
 * so it decides from what the tap delivers. Measured with a sandboxed probe on macOS 27 (2026-12-13):
 *   allowed, sound playing    every call returns noErr, buffers arrive with sound in them
 *   allowed, nothing playing  noErr, buffers of exact zeros
 *   not asked yet (prompt up) noErr, buffers of exact zeros
 *   denied                    noErr, buffers of exact zeros
 * A turned-down tap is not an error: it hears silence. So sound in the call side is proof it is allowed, and silence
 * proves nothing (no call yet, or a muted Mac). Only a tap that fails to start says it can't hear, and the recorder
 * reports that itself (warn no-system-audio).
 */

/** The store build's answer: heard sound once → granted; asked → asked ("Check in Settings"); never denied */
export const storeAudioAccess = (o: { asked: boolean; heard: boolean }): Access =>
  o.heard ? 'granted' : o.asked ? 'asked' : 'unknown'

/** any sample that isn't exactly zero: a refused or idle tap gives exact zeros */
export const hearsSound = (samples: Float32Array): boolean => {
  for (let i = 0; i < samples.length; i++) if (samples[i] !== 0) return true
  return false
}

/**
 * Whether recording start says this one is missing. The store build can't know call audio is off, so it says so only
 * when it is known to be: a status of denied (never, today). Everything else, unknown included, stays quiet.
 */
export const warnsMissing = (kind: 'mic' | 'systemAudio', access: Access, store: boolean): boolean =>
  store && kind === 'systemAudio' ? access === 'denied' : access !== 'granted'

/** The auto-start before a call: the mic allowed, and call audio allowed (or, in the store build, not known to be off) */
export const canRecordWith = (status: Pick<PermissionStatus, 'mic' | 'systemAudio'>, store: boolean): boolean =>
  status.mic === 'granted' && (store ? status.systemAudio !== 'denied' : status.systemAudio === 'granted')

/** Calls heard() once, the first time the call side (the tap) carries sound; returns a stop function */
type PcmListener = (track: 'me' | 'them', ms: number, s: Float32Array) => void
export function watchCallAudio(c: { on(e: 'pcm', fn: PcmListener): unknown; off(e: 'pcm', fn: PcmListener): unknown }, heard: () => void): () => void {
  const fn: PcmListener = (track, _ms, s) => {
    if (track !== 'them' || !hearsSound(s)) return
    c.off('pcm', fn)
    heard()
  }
  c.on('pcm', fn)
  return () => { c.off('pcm', fn) }
}
