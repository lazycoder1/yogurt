import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import { captureUrl, type ScreenCapture } from '../../../shared/teardown'

/** The meeting's Teardown captures, kept current as new ones are saved */
export function useCaptures(meetingId: string): ScreenCapture[] {
  const [list, setList] = useState<ScreenCapture[]>([])
  useEffect(() => {
    let alive = true
    const load = () => { void window.yogurt.teardown.list(meetingId).then(l => { if (alive) setList(l) }, () => {}) }
    load()
    const off = window.yogurt.teardown.onChanged(id => { if (id === meetingId) load() })
    return () => { alive = false; off() }
  }, [meetingId])
  return list
}

/** One capture in the transcript: a thumbnail at the moment it was frozen. Click to see it large, in place. */
export function TranscriptCapture({ capture }: { capture: ScreenCapture }) {
  const [open, setOpen] = useState(false)
  const [broken, setBroken] = useState(false)
  // served by main (yogurt-capture://), which the shipped CSP allows for images
  const url = captureUrl(capture.id)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  const time = clock(capture.atMs)
  return (
    <figure className="td-capture" data-testid="transcript-capture" data-at={capture.atMs}>
      <button type="button" className="td-capture-thumb" onClick={() => setOpen(true)} aria-label={t('Open the capture from {time}', { time })}
        style={{ aspectRatio: `${capture.width || 16} / ${capture.height || 10}` }}>
        {!broken && <img src={url} alt="" draggable={false} onError={() => setBroken(true)} />}
      </button>
      <figcaption className="td-capture-meta">
        <span className="td-capture-badge tabular-nums">{t('Annotated')} · {time}</span>
        {capture.notes.length > 0 && <span className="td-capture-notes">{capture.notes.join(' · ')}</span>}
        <button type="button" className="td-capture-remove" onClick={() => { void window.yogurt.teardown.remove(capture.id) }}>{t('Remove')}</button>
      </figcaption>
      {open && !broken && createPortal(
        <div className="td-lightbox" role="dialog" aria-label={t('Capture from {time}', { time })} onClick={() => setOpen(false)}><img src={url} alt="" /></div>, document.body)}
    </figure>
  )
}
