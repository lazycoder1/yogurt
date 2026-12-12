import { mcpServerName, productName } from '../../shared/project'
import { AUDIO_SPEAKER } from '../../shared/audioUpload'
import { isMine, micVoice } from '../../shared/micVoice'
import { spokenLanguageName, type Spoken } from '../../shared/spoken'
import type { ContextChip } from '../../shared/askContext'
import { toMarkdownFile, transcriptDoc } from '../../shared/exportNotes'
import { t } from '../../shared/i18n'
import { docToMd } from '../../shared/markdown'
import { clock as fileClock } from '../../shared/transcript'
import type { ScreenCapture } from '../../shared/teardown'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LibrarySource, StartResult } from '../../shared/types'
import type { CalEvent, CalendarStatus } from '../calendar'
import type { Meeting, Person, Store } from '../store'
import { Refusal, str, list, oneOf, day, type Args } from './args'
import { changeTools, changeHandlers } from './changes'
import { importTools, importHandlers } from './importMeeting'

/**
 * Yogurt as an MCP server, so an AI app on this Mac (Claude, Cursor, …) can use the person's meetings: JSON-RPC
 * messages in, answers out (socket.ts carries them; the yogurt-mcp helper connects the app to it).
 * Off until the person turns it on in Settings: until then every tool says where to turn it on and gives nothing.
 * Reading is all it does unless the person also lets AI apps make changes; then each change goes through the same
 * functions the app's own buttons use. Nothing is ever deleted for good: meetings go to the Trash.
 * Text here goes to the other app's model, never to Yogurt's interface, so it is not translated.
 */

type Track = 'me' | 'them'
export type SaveOutcome = 'saved' | 'busy' | 'too-long' | 'failed'
/** what the app does for AI apps: the functions behind its own buttons (index.ts), so nothing is done twice over */
export type McpApp = {
  ask(question: string, chips: ContextChip[]): Promise<{ unavailable: 'model' | 'recording' } | { answer: string; sources: LibrarySource[]; stopped?: true }>
  comingUp(): Promise<{ status: CalendarStatus; events: CalEvent[] }>
  calendarDay(at: number): Promise<{ status: CalendarStatus; events: CalEvent[] }>
  settings(): { myName: string; locale: string; spoken: Spoken; summaryLanguage: string; jargon: string[]; stopWhenCallEnds: boolean; keepRecordings: boolean; liveTranscript: boolean; transcriptionTiming: import('../../shared/types').TranscriptionTiming; summaryTiming: import('../../shared/types').SummaryTiming }
  /** the windows hear that meetings or folders changed */
  changed(what: 'meetings' | 'folders'): void
  /** a meeting came in from another app: shown, searched and read for Ask like one recorded here */
  imported(id: string): void
  rename(id: string, title: string): boolean
  setAttendees(id: string, people: Person[]): boolean
  linkEvent(id: string, eventId: string, day?: number): Promise<boolean>
  /** the note for a calendar event before it happens, made or the one there is; null when the event isn't on the calendar */
  prepare(eventId: string, day?: number): Promise<string | null>
  unlinkEvent(id: string): boolean
  trash(id: string): 'trashed' | 'recording' | 'missing' | 'failed' | 'save-pending'
  restore(id: string): boolean
  setMyNotes(id: string, md: string): SaveOutcome
  setSummary(id: string, md: string): SaveOutcome
  /** "Write again", with the person's instruction if any */
  rewriteSummary(id: string, instruction: string): 'queued' | 'busy'
  notesReady(): boolean
  startRecording(o: { title?: string; eventId?: string }): Promise<StartResult>
  pauseRecording(id: string, paused: boolean): boolean
  stopRecording(id: string): boolean
  recording(): Meeting | null
  setJargon(terms: string[]): string[]
  setSpoken(v: Spoken): boolean
  setSummaryLanguage(v: string): boolean
  setTranscriptionTiming(v: import('../../shared/types').TranscriptionTiming): boolean
  setSummaryTiming(v: import('../../shared/types').SummaryTiming): boolean
}
export type McpDeps = {
  store: Store
  enabled: () => boolean
  /** Settings' "Let AI apps make changes": off unless the person turned it on */
  changesEnabled: () => boolean
  /** the person using Yogurt, by name: "You" means nothing to another app */
  me: () => string
  version: string
  /** a finished meeting's audio files (none while it records) */
  audio: (id: string) => Promise<Array<{ track: Track; path: string }>>
  app: McpApp
  /** Teardown: the folder a meeting's saved screen captures are in, on this computer */
  capturesDir: (meetingId: string) => string
  /** a PNG made at most maxEdge pixels on its longer side, as PNG or JPEG (the app uses Electron's nativeImage); null when it can't be read. Left out, big captures are refused */
  shrinkImage?: (png: Uint8Array, maxEdge: number, as: 'png' | 'jpeg') => { data: Uint8Array; width: number; height: number } | null
  /** the computer, for the words other apps' models read (a Mac when left out) */
  platform?: string
  /** main.log, which goes in public issues: ids and outcomes only, never names or words */
  log?: (line: string) => void
}
export type Mcp = { handle(msg: unknown): Promise<object | null> }
/** what a tool gives back: words, or (get_capture_image) words and a picture */
export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export type Tool = { name: string; description: string; inputSchema: object; annotations: object }

/** newest first: the app asked for one of these, it gets that one; otherwise the newest */
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']

export const idArg = { type: 'string', description: 'The meeting id, from list_meetings or search' }
export const folderArg = { type: 'string', description: 'A folder: its id or name, from list_folders' }
const inFolder = { type: 'string', description: 'Only meetings in this folder: its id or name, from list_folders' }
const person = { type: 'string', description: 'Only meetings with this person: their name or email, from list_people' }
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
/** The reading tools, in this computer's words: a Mac records AAC in .m4a, Windows and Linux Ogg Opus (a backup can bring either) */
const readTools = (platform: string): Tool[] => [
  { name: 'list_folders', description: 'The folders the person files meetings in: id, name and how many meetings each holds. Pass a folder to list_meetings or search to read only its meetings.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'list_meetings', description: `Meetings recorded in ${productName}, newest first: id, title, start and end (ISO times), people invited (attendees: name and email from the calendar), call app, and the folders it is in. Optional query finds meetings by words in their title, transcript or notes; optional folder keeps only that folder's meetings; optional person keeps only meetings with them.`,
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, folder: inFolder, person, limit: { type: 'number', description: 'Most to return (default 20, at most 100)' }, before: { type: 'string', description: 'Only meetings that started before this ISO time, to page back' } } } },
  { name: 'get_meeting', description: `One meeting: its details, its attendees with their emails, the calendar event it is linked to (calendar_event: title, start, end, calendar; null when none), the folder ${productName} suggests for it (suggested_folder, null when none), the notes the person typed (myNotes) and ${productName}'s written summary (Markdown).`,
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'] } },
  { name: 'get_transcript', description: 'What was said in a meeting, line by line with who said it, with the screen captures the person marked up during it in their place. format "text" (default): "[mm:ss] Name: words" lines, and a capture as "[mm:ss] [Screen capture #12: \"words typed on it\" · \"more words\"]". format "lines": JSON with start_ms, end_ms, speaker, is_me and text; a capture is an entry with type "capture", capture_id, at_ms, notes, width and height. "Them" is the other side of the call when the call app gave no name. get_captures gives the captures\' image files. captures false leaves them out.',
    inputSchema: { type: 'object', properties: { id: idArg, format: { type: 'string', enum: ['text', 'lines'] }, captures: { type: 'boolean', description: 'Include screen captures (default true)' } }, required: ['id'] } },
  { name: 'live_transcript', description: `What is being said in the meeting ${productName} is recording right now, so you can follow it and answer questions about it while it happens: the meeting (no id needed) and its lines so far. Pass since_ms (next_since_ms from the last call) to get only the lines said since. Lines come in a few seconds after they are said, and only when ${productName} transcribes live.`,
    inputSchema: { type: 'object', properties: { since_ms: { type: 'number', description: 'next_since_ms from the last call: only lines that end after it' } } } },
  { name: 'search', description: 'Finds words across every meeting (titles, transcripts, notes): meeting id, title, start and a snippet with the matched words in **bold**. Optional person keeps only meetings with them.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, folder: inFolder, person, limit: { type: 'number', description: 'Most meetings to return (default 20, at most 100)' } }, required: ['query'] } },
  { name: 'ask', description: `${productName} answers a question from the person's meetings itself, on this computer, with numbered sources ([1], [2]) naming the meeting and the moment. Optional folder or meeting_ids limit what it reads. Slower than search (it writes an answer); use it for questions that need meetings read and put together.`,
    inputSchema: { type: 'object', properties: { question: { type: 'string' }, folder: { type: 'string', description: 'Only meetings in this folder' }, meeting_ids: { type: 'array', items: { type: 'string' }, description: 'Only these meetings (at most 40)' } }, required: ['question'] } },
  { name: 'list_people', description: "The people in the person's meetings: name and email (null when the calendar gave none). Pass one as person to list_meetings or search.",
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Most to return (default 200, at most 1000)' } } } },
  { name: 'upcoming_meetings', description: `What is on the person's calendar for the rest of today and tomorrow, soonest first: event_id, title, start, end, calendar, meeting_link (the call's address, null when none), attendees, and meeting_id when ${productName} already has notes for it.`,
    inputSchema: { type: 'object', properties: {} } },
  { name: 'calendar_day', description: "The events on one day of the person's calendar, earliest first, the same way upcoming_meetings gives them.",
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'The day, like 2026-11-03' } }, required: ['date'] } },
  { name: 'list_trash', description: 'Meetings in the Trash: id, title, start and when they were moved there. They are deleted for good 30 days after. restore_meeting brings one back.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'get_settings', description: `${productName}'s settings that shape notes: the person's name, the interface language, the language spoken in meetings, the language summaries are written in, custom words spelled right in transcripts, when transcription and summaries run, whether recording stops when a call ends, and whether audio is kept.`,
    inputSchema: { type: 'object', properties: {} } },
  { name: 'export_meeting', description: `A meeting as one Markdown document, as ${productName}'s Export Markdown saves it: title, date, people, the notes, and the transcript. Screen captures the person marked up are in the transcript where they were taken, each with the words typed on it and its image file's path (Export Markdown in the app leaves them out). side "summary" (default) uses ${productName}'s summary, "my_notes" the person's own notes.`,
    inputSchema: { type: 'object', properties: { id: idArg, side: { type: 'string', enum: ['summary', 'my_notes'] } }, required: ['id'] } },
  { name: 'get_audio', description: platform === 'darwin'
    ? "A meeting's recording as files on this Mac: one per side (track me: the person's microphone; them: the other side of the call), AAC in .m4a. Gives paths, which apps on this Mac can open."
    : "A meeting's recording as files on this computer: one per side (track me: the person's microphone; them: the other side of the call), Ogg Opus in .ogg (AAC in .m4a for a meeting recorded on a Mac). Gives paths, which apps on this computer can open.",
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'] } },
  { name: 'get_captures', description: `The screen captures the person took during a meeting (Teardown: they froze the screen, drew and typed on it to point things out), in time order: capture_id, at (mm:ss into the meeting) and at_ms, notes (the words typed on it, top to bottom), width and height in pixels, and path, the PNG file on this ${platform === 'darwin' ? 'Mac' : 'computer'}. Open the path to look at one; get_capture_image gives one as an image instead.`,
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'] } },
  { name: 'get_capture_image', description: `One screen capture as an image, for an app that can't open files on this ${platform === 'darwin' ? 'Mac' : 'computer'}: made at most ${CAPTURE_EDGE} pixels on its longer side, a PNG or, when that is too big to send, a JPEG (the file at its path is the full-size PNG).`,
    inputSchema: { type: 'object', properties: { capture_id: { type: 'number', description: 'The capture, from get_captures or get_transcript' } }, required: ['capture_id'] } },
].map((t) => ({ ...t, annotations: readOnly }))
/** get_capture_image: a long side of 1568 is what Claude's models scale any image down to, so a bigger one only costs more */
export const CAPTURE_EDGE = 1568
/** and the image it sends at most: 5 MB once in base64, the most an image may be for Claude */
export const CAPTURE_BYTES = 3_750_000
export const mcpTools = (platform: string): Tool[] => [...readTools(platform), ...changeTools, ...importTools]
export const MCP_TOOLS = mcpTools('darwin')
/** the tools that change something: only with "Let AI apps make changes" on */
const CHANGES = new Set([...changeTools, ...importTools].map((t) => t.name))

export const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString())
const clock = (ms: number) => { const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60; const p = (n: number) => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}` }
const limitOf = (v: unknown, def = 20, max = 100) => (typeof v === 'number' && v >= 1 ? Math.min(max, Math.floor(v)) : def)
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
/** only ids go in the log: a meeting's or folder's id is a UUID, a name is not */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** spoken lines and screen captures in time order: a capture comes after every line that started by its moment */
export function interleave<L extends { startMs: number }>(lines: L[], caps: ScreenCapture[]): Array<{ line: L } | { capture: ScreenCapture }> {
  const out: Array<{ line: L } | { capture: ScreenCapture }> = []
  let i = 0
  for (const line of lines) {
    while (i < caps.length && caps[i].atMs < line.startMs) out.push({ capture: caps[i++] })
    out.push({ line })
  }
  while (i < caps.length) out.push({ capture: caps[i++] })
  return out
}
/** a capture in get_transcript's text: its time, id and the words typed on it, each quoted (JSON-escaped) so none can pass for speech */
export const captureLine = (c: ScreenCapture) => `[${clock(c.atMs)}] [Screen capture #${c.id}${c.notes.length ? `: ${c.notes.map((n) => JSON.stringify(n)).join(' · ')}` : ''}]`

/** what the change and import tools share with the reading ones */
export type Ctx = {
  d: McpDeps
  meetingOf: (v: unknown) => Meeting
  folderOf: (v: unknown) => ReturnType<Store['folders']>[number] | undefined
  summary: (m: Meeting) => object
  log: (line: string) => void
}

export function createMcp(d: McpDeps): Mcp {
  const mac = (d.platform ?? 'darwin') === 'darwin'
  const listed = mcpTools(d.platform ?? 'darwin')
  const log = d.log ?? ((line: string) => console.info('MCP', line))
  // the calendar's people with their emails (null when the calendar gave none): another app can write to them or match them
  const summary = (m: Meeting) => ({ id: m.id, title: m.title, start: iso(m.startedAt), end: iso(m.endedAt), people: m.attendees.map((a) => a.name),
    attendees: m.attendees.map((a) => ({ name: a.name, email: a.email ?? null })), app: m.app, recording: m.state === 'recording',
    ...(m.source === 'import' ? { imported: true } : {}),
    folders: d.store.foldersOf(m.id).map((f) => ({ id: f.id, name: f.name })) })
  /** a folder by id or name (any case); an unknown one names the folders there are */
  const folderOf = (v: unknown) => {
    const want = text(v)
    if (!want) return undefined
    const all = d.store.folders()
    const f = all.find((x) => x.id === want) ?? all.find((x) => x.name.toLowerCase() === want.toLowerCase())
    if (!f) throw new Refusal(`No folder ${JSON.stringify(want)}. The folders are: ${all.map((x) => x.name).join(', ') || 'none yet'}.`)
    return f
  }
  /** a person by email or full name (any case); an unknown one names a few people there are */
  const personOf = (v: unknown): Person | undefined => {
    const want = text(v)?.toLowerCase()
    if (!want) return undefined
    const all = d.store.searchPeople()
    const p = all.find((x) => x.email?.toLowerCase() === want) ?? all.find((x) => x.name.trim().toLowerCase() === want)
    if (p) return p
    const close = all.filter((x) => want.split(/\s+/).some((w) => x.name.toLowerCase().includes(w) || x.email?.toLowerCase().includes(w))).slice(0, 10)
    throw new Refusal(`No one called ${JSON.stringify(text(v))} is in the meetings. ${close.length ? `Close: ${close.map((x) => x.email ? `${x.name} <${x.email}>` : x.name).join(', ')}.` : 'list_people gives everyone.'}`)
  }
  /** the calendar event the meeting is linked to, as last read (it stays without calendar access); null for none */
  const calendarEvent = (m: Meeting) => (m.eventId
    ? { title: m.eventTitle ?? null, start: iso(m.eventStartedAt ?? null), end: iso(m.eventEndedAt ?? null), calendar: m.eventCalendarName ?? null }
    : null)
  const meetingOf = (v: unknown) => {
    const m = typeof v === 'string' ? d.store.meeting(v) : undefined
    // a meeting in the Trash is gone as far as AI apps can tell
    if (!m || m.trashedAt != null) throw new Refusal(`No meeting with id ${JSON.stringify(v ?? null)}. list_meetings or search gives the ids.`)
    return m
  }
  /** the folder Yogurt suggests for a meeting not filed yet, as the note's header offers it */
  const suggestedFolder = (m: Meeting) => {
    if (d.store.foldersOf(m.id).length) return null
    const s = d.store.folderSuggestion(m.id)
    const f = s.state === 'pending' && s.folderId ? d.store.folder(s.folderId) : undefined
    return f ? { id: f.id, name: f.name } : null
  }
  const who = (speaker: string | null, track: Track) => (speaker === AUDIO_SPEAKER ? 'Audio' : speaker === 'me' || (track === 'me' && !micVoice({ track, speaker })) ? d.me() || 'You' : speaker || 'Them')
  const events = (r: { status: CalendarStatus; events: CalEvent[] }) => {
    if (!r.events.length && r.status !== 'granted') {
      return r.status === 'unsupported' ? `${productName} has no calendar on this computer. The person can add a calendar link in ${productName}: Settings, Calendars.`
        : `${productName} can't read the calendar (${r.status === 'error' ? 'reading it failed' : 'it has no access'}). The person can connect it in ${productName}: Settings, Calendars.`
    }
    return JSON.stringify(r.events.map((e) => {
      const note = [e.id, ...(e.aliases ?? [])].map((id) => d.store.meetingForEvent(id)).find((m) => m && m.trashedAt == null)
      return { event_id: e.id, title: e.title, start: iso(e.start), end: iso(e.end), calendar: e.calendar?.name ?? null, meeting_link: e.url?.trim() || null,
        attendees: e.attendees.map((a) => ({ name: a.name, email: a.email ?? null })), meeting_id: note?.id ?? null }
    }), null, 2)
  }
  /** a person narrows search the way search's people chips do (all their meetings, newest first, before the limit) */
  const searchIn = (q: string, limit: number, folder?: string, p?: Person) => (p ? d.store.search(q, Infinity, folder, { people: [p] }) : d.store.search(q, limit, folder))

  /** a meeting's captures (none for a meeting in the Trash: meetingOf refuses those first) */
  const captureFile = (c: ScreenCapture) => join(d.capturesDir(c.meetingId), basename(c.file))
  const capturesOf = (m: Meeting) => d.store.captures(m.id)

  const tools: Record<string, (a: Args) => Promise<string | Content[]>> = {
    async list_folders() {
      return JSON.stringify(d.store.folders().map((f) => ({ id: f.id, name: f.name, meetings: f.count })), null, 2)
    },
    async list_meetings(a) {
      const limit = limitOf(a.limit)
      const q = text(a.query)
      const f = folderOf(a.folder)
      const p = personOf(a.person)
      const before = text(a.before) ? Date.parse(String(a.before)) : undefined
      const earlier = (m: Meeting | undefined): m is Meeting => !!m && (before == null || Number.isNaN(before) || m.startedAt < before)
      const found = q || p
        ? searchIn(q ?? '', limit, f?.id, p).map((h) => d.store.meeting(h.meetingId)).filter(earlier).slice(0, limit)
        : f
          ? d.store.folderMeetingIds(f.id).map((mid) => d.store.meeting(mid)).filter(earlier).slice(0, limit)
          : d.store.meetings({ before: Number.isNaN(before) ? undefined : before, limit })
      return JSON.stringify(found.map(summary), null, 2)
    },
    async get_meeting(a) {
      const m = meetingOf(a.id)
      const n = d.store.notes(m.id)
      return JSON.stringify({ ...summary(m), calendar_event: calendarEvent(m), suggested_folder: suggestedFolder(m), myNotes: n.mine, summary: n.enhanced }, null, 2)
    },
    async get_transcript(a) {
      const m = meetingOf(a.id)
      const lines = d.store.segments(m.id)
      const all = interleave(lines, a.captures === false ? [] : capturesOf(m))
      if (a.format === 'lines') {
        return JSON.stringify(all.map((x) => ('line' in x
          ? { start_ms: x.line.startMs, end_ms: x.line.endMs, speaker: who(x.line.speaker, x.line.track), is_me: isMine(x.line), text: x.line.text }
          : { type: 'capture', capture_id: x.capture.id, at_ms: x.capture.atMs, notes: x.capture.notes, width: x.capture.width, height: x.capture.height })), null, 2)
      }
      return all.map((x) => ('line' in x ? `[${clock(x.line.startMs)}] ${who(x.line.speaker, x.line.track)}: ${x.line.text}` : captureLine(x.capture))).join('\n') || 'Nothing was transcribed in this meeting.'
    },
    async live_transcript(a) {
      const m = d.app.recording()
      if (!m) return 'Nothing is recording right now. get_transcript reads a meeting once it is recorded.'
      const since = a.since_ms
      if (since !== undefined && (typeof since !== 'number' || !Number.isFinite(since) || since < 0)) throw new Refusal('since_ms must be a number of milliseconds (next_since_ms from the last call).')
      const all = d.store.segments(m.id)
      const live = d.app.settings().transcriptionTiming === 'live'
      return JSON.stringify({
        meeting_id: m.id, title: m.title, start: iso(m.startedAt), transcribing_live: live,
        ...(live ? {} : { note: `${productName} transcribes this meeting after it ends (Settings, Recording & notes), so there are no lines yet. get_transcript reads it then.` }),
        lines: all.filter((x) => since === undefined || x.endMs > since).map((x) => ({ start_ms: x.startMs, end_ms: x.endMs, speaker: who(x.speaker, x.track), is_me: isMine(x), text: x.text })),
        next_since_ms: Math.max(typeof since === 'number' ? since : 0, ...all.map((x) => x.endMs)),
      }, null, 2)
    },
    async search(a) {
      const q = text(a.query)
      if (!q) throw new Refusal('search needs a query.')
      const limit = limitOf(a.limit)
      return JSON.stringify(searchIn(q, limit, folderOf(a.folder)?.id, personOf(a.person)).slice(0, limit).flatMap((h) => {
        const m = d.store.meeting(h.meetingId)
        return m ? [{ meeting_id: m.id, title: m.title, start: iso(m.startedAt), snippet: h.parts.map((p) => (p.hit ? `**${p.text}**` : p.text)).join('') || h.snippet }] : []
      }), null, 2)
    },
    async ask(a) {
      const question = str(a, 'question', { max: 4000, required: true })!
      const f = folderOf(a.folder)
      const ids = (list(a, 'meeting_ids', { max: 40 }) ?? []).map((id) => meetingOf(id).id)
      const chips: ContextChip[] = [...(f ? [{ kind: 'folder' as const, id: f.id }] : []), ...[...new Set(ids)].map((id) => ({ kind: 'meeting' as const, id }))]
      const got = await d.app.ask(question, chips)
      if ('unavailable' in got) {
        throw new Refusal(got.unavailable === 'model'
          ? `${productName}'s notes model is still downloading, so it can't answer questions yet. Use search and get_transcript instead, or ask again later.`
          : `${productName} is recording a meeting, and on this ${mac ? 'Mac' : 'computer'} it answers questions once the recording ends. Use search and get_transcript meanwhile.`)
      }
      return JSON.stringify({
        answer: got.answer, ...(got.stopped ? { note: 'The answer took too long and was stopped; this is what was written.' } : {}),
        sources: got.sources.map((s) => ({ n: s.n, meeting_id: s.meetingId, title: s.title, start: iso(s.startedAt), at: s.atMs == null ? null : clock(s.atMs), excerpt: s.excerpt?.slice(0, 600) ?? null })),
      }, null, 2)
    },
    async list_people(a) {
      return JSON.stringify(d.store.searchPeople().slice(0, limitOf(a.limit, 200, 1000)).map((p) => ({ name: p.name, email: p.email ?? null })), null, 2)
    },
    async upcoming_meetings() { return events(await d.app.comingUp()) },
    async calendar_day(a) { return events(await d.app.calendarDay(day(a, 'date', { required: true })!)) },
    async list_trash() {
      return JSON.stringify(d.store.trashed().map((m) => ({ id: m.id, title: m.title, start: iso(m.startedAt), trashed_at: iso(m.trashedAt) })), null, 2)
    },
    async get_settings() {
      const s = d.app.settings()
      return JSON.stringify({ my_name: s.myName, interface_language: s.locale,
        spoken_language: s.spoken === 'multi' ? 'multi (any language, heard per meeting)' : `${s.spoken} (${spokenLanguageName(s.spoken, 'en')} only)`,
        summary_language: s.summaryLanguage || "each meeting's own language", custom_words: s.jargon,
        stop_recording_when_call_ends: s.stopWhenCallEnds, keep_audio_recordings: s.keepRecordings, live_transcript: s.liveTranscript, transcription_timing: s.transcriptionTiming, summary_timing: s.summaryTiming }, null, 2)
    },
    async export_meeting(a) {
      const m = meetingOf(a.id)
      const n = d.store.notes(m.id)
      const side = oneOf(a, 'side', ['summary', 'my_notes'] as const) ?? 'summary'
      const notes = side === 'summary' && n.enhanced != null ? n.enhanced : n.mine
      const segments = d.store.segments(m.id), caps = capturesOf(m)
      // without captures it is exactly Export Markdown's file; the app's own export is left as it is
      if (!caps.length) return toMarkdownFile(m, notes, segments)
      const parts: string[] = []
      let said: typeof segments = []
      const flush = () => { if (said.length) parts.push(docToMd(transcriptDoc(said, { gap: true }))); said = [] }
      for (const x of interleave(segments, caps)) {
        if ('line' in x) { said.push(x.line); continue }
        flush()
        const c = x.capture
        // the file's own way of writing a time, as its speakers have it
        parts.push([`**Screen capture #${c.id}** (${fileClock(c.atMs)})`, ...c.notes.map((w) => `> ${w.replace(/\s*\n\s*/g, ' ')}`),
          `![Screen capture #${c.id} at ${fileClock(c.atMs)}](<${captureFile(c)}>)`].join('\n\n'))
      }
      flush()
      return `${toMarkdownFile(m, notes, []).trimEnd()}\n\n## ${t('Transcript')}\n\n${parts.join('\n\n')}\n`
    },
    async get_audio(a) {
      const m = meetingOf(a.id)
      if (m.state === 'recording') throw new Refusal('This meeting is still being recorded. Its audio is ready once it stops.')
      const files = (await d.audio(m.id)).map((f) => ({ track: f.track, who: f.track === 'me' ? `${d.me() || 'The person'} (the microphone)` : 'the other side of the call', path: f.path }))
      return JSON.stringify({ files }, null, 2)
    },
    async get_captures(a) {
      const m = meetingOf(a.id)
      const caps = await Promise.all(capturesOf(m).map(async (c) => {
        const path = captureFile(c)
        const there = await stat(path).then((s) => s.isFile(), () => false)
        return { capture_id: c.id, at: clock(c.atMs), at_ms: c.atMs, notes: c.notes, width: c.width, height: c.height, path, ...(there ? {} : { missing: true }) }
      }))
      return JSON.stringify({ meeting_id: m.id, title: m.title, captures: caps,
        ...(caps.length ? {} : { note: 'No screen captures were taken in this meeting.' }) }, null, 2)
    },
    async get_capture_image(a) {
      const id = a.capture_id
      const c = typeof id === 'number' && Number.isSafeInteger(id) ? d.store.capture(id) : undefined
      if (!c) throw new Refusal(`No screen capture ${JSON.stringify(id ?? null)}. get_captures gives a meeting's capture ids.`)
      meetingOf(c.meetingId)
      const path = captureFile(c)
      const original = await readFile(path).catch(() => null)
      if (!original) throw new Refusal(`Screen capture #${c.id}'s image file is missing (${path}).`)
      let sent = { data: original as Uint8Array, width: c.width, height: c.height }, mimeType = 'image/png'
      // too wide or too heavy: made smaller as a PNG, and as a JPEG when even that is too heavy (a photo, a video frame)
      if (Math.max(c.width, c.height) > CAPTURE_EDGE || original.length > CAPTURE_BYTES) {
        const small = d.shrinkImage?.(original, CAPTURE_EDGE, 'png')
        if (!small) throw new Refusal(`Screen capture #${c.id} is too big to send as an image. Its file is at ${path}.`)
        sent = small
        if (sent.data.length > CAPTURE_BYTES) {
          const jpeg = d.shrinkImage?.(original, CAPTURE_EDGE, 'jpeg')
          if (jpeg) { sent = jpeg; mimeType = 'image/jpeg' }
        }
      }
      if (sent.data.length > CAPTURE_BYTES) throw new Refusal(`Screen capture #${c.id} is still over ${Math.round(CAPTURE_BYTES / 1e5) / 10} MB made ${CAPTURE_EDGE} pixels wide, too big to send as an image. Its file is at ${path}.`)
      const { width, height } = sent
      const about = { capture_id: c.id, meeting_id: c.meetingId, at: clock(c.atMs), at_ms: c.atMs, notes: c.notes, width, height,
        ...(width !== c.width || height !== c.height ? { original_width: c.width, original_height: c.height } : {}), path }
      return [{ type: 'text', text: JSON.stringify(about, null, 2) }, { type: 'image', data: Buffer.from(sent.data).toString('base64'), mimeType }]
    },
  }
  const ctx: Ctx = { d, meetingOf, folderOf, summary, log }
  Object.assign(tools, changeHandlers(ctx), importHandlers(ctx))

  const ok = (msgId: unknown, result: object) => ({ jsonrpc: '2.0', id: msgId, result })
  const fail = (msgId: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: msgId ?? null, error: { code, message } })
  const said = (msgId: unknown, body: string, isError = false) => ok(msgId, { content: [{ type: 'text', text: body }], ...(isError ? { isError: true } : {}) })
  /** a change, by tool and the ids it named: what happened, for main.log */
  const logged = (name: string, a: Args, outcome: string) => {
    const ids = Object.values(a).filter((v): v is string => typeof v === 'string' && UUID.test(v))
    log(`${name} ${outcome}${ids.length ? ` ${ids.join(' ')}` : ''}`)
  }

  return {
    async handle(msg) {
      if (!msg || typeof msg !== 'object' || (msg as { jsonrpc?: unknown }).jsonrpc !== '2.0' || typeof (msg as { method?: unknown }).method !== 'string') return fail(null, -32600, 'Not a JSON-RPC request')
      const { id: msgId, method, params } = msg as { id?: unknown; method: string; params?: Record<string, unknown> }
      // a notification: nothing comes back
      if (msgId === undefined) return null
      if (method === 'initialize') {
        const asked = params?.protocolVersion
        return ok(msgId, {
          protocolVersion: VERSIONS.includes(String(asked)) ? asked : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: mcpServerName, title: productName, version: d.version },
          instructions: `${productName} holds the person's meeting notes, transcripts and recordings on this ${mac ? 'Mac' : 'computer'}. Use list_meetings or search to find a meeting, then get_meeting, get_transcript or get_audio. During a meeting, live_transcript follows what is being said.`
            + ' The person can also freeze the screen during a meeting and draw and type on it to point things out: get_transcript shows these screen captures in their place with the words typed on them, and get_captures gives each one\'s image file to look at.'
            + ` With changes allowed in ${productName}'s Settings, it can also file and edit meetings, take notes of a call, write a meeting's summary or the person's notes (set_summary, set_my_notes), and bring in meetings from other notes apps (create_meeting).`,
        })
      }
      if (method === 'ping') return ok(msgId, {})
      if (method === 'tools/list') return ok(msgId, { tools: listed })
      if (method === 'tools/call') {
        const name = String(params?.name ?? '')
        const tool = tools[name]
        const a = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments as Args : {}
        if (!tool) return said(msgId, `${productName} has no tool called ${name}.`, true)
        if (!d.enabled()) return said(msgId, `${productName} has connecting AI apps turned off. The person can turn it on in ${productName}: Settings, AI apps.`, true)
        const change = CHANGES.has(name)
        if (change && !d.changesEnabled()) {
          logged(name, a, 'refused: changes off')
          return said(msgId, `${productName} lets AI apps read meetings but not change them. The person can allow changes in ${productName}: Settings, AI apps, "Let AI apps make changes".`, true)
        }
        try {
          const body = await tool(a)
          if (change) logged(name, a, 'ok')
          return typeof body === 'string' ? said(msgId, body) : ok(msgId, { content: body })
        } catch (e) {
          if (e instanceof Refusal) { if (change) logged(name, a, 'refused'); return said(msgId, e.message, true) }
          console.error(`mcp: ${name} failed`, e)
          if (change) logged(name, a, 'failed')
          return said(msgId, `${productName} couldn't do that (${name}). Try again.`, true)
        }
      }
      return fail(msgId, -32601, `${productName} doesn't do ${method}`)
    },
  }
}
