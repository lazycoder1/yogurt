import { describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { CAPTURE_BYTES, CAPTURE_EDGE, type Mcp } from '../src/main/mcp/server'
import { setup, call, json } from './mcpRig'

/** Teardown's screen captures, as AI apps read them: in the transcript, as files, and one as an image */

/** a real PNG of one colour, width by height */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

/** the rig's meeting with lines at 0:05, 1:05 and 1:10, and captures before, among and after them */
function withCaptures(o: Parameters<typeof setup>[0] = {}) {
  const r = setup(o)
  const dir = join(r.dir, 'meetings', r.older.id, 'captures'); mkdirSync(dir, { recursive: true })
  const add = (atMs: number, notes: string[], width = 40, height = 30, bytes: Buffer = png(width, height)) => {
    const file = `capture_${atMs}.png`
    writeFileSync(join(dir, file), bytes)
    return r.store.addCapture({ meetingId: r.older.id, atMs, file, notes, width, height, createdAt: Date.now() })
  }
  return { ...r, dir, add }
}
const image = async (mcp: Mcp, capture_id: unknown) => {
  const r = await mcp.handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'get_capture_image', arguments: { capture_id } } }) as { result: { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean } }
  return r.result
}

describe('screen captures over MCP', () => {
  it('a meeting with no captures reads exactly as it did before', async () => {
    const { mcp, older, newer } = setup()
    expect((await call(mcp, 'get_transcript', { id: older.id })).text).toBe('[00:05] Sam Rivera: Can we keep travel flat?\n[01:05] Ann Lee: Travel spend is down a little.\n[01:10] Them: Sure.')
    expect(await json(mcp, 'get_transcript', { id: older.id, format: 'lines' })).toEqual([
      { start_ms: 5_000, end_ms: 7_000, speaker: 'Sam Rivera', is_me: true, text: 'Can we keep travel flat?' },
      { start_ms: 65_000, end_ms: 68_000, speaker: 'Ann Lee', is_me: false, text: 'Travel spend is down a little.' },
      { start_ms: 70_000, end_ms: 71_000, speaker: 'Them', is_me: false, text: 'Sure.' },
    ])
    expect((await call(mcp, 'get_transcript', { id: newer.id })).text).toBe('Nothing was transcribed in this meeting.')
    expect((await call(mcp, 'export_meeting', { id: older.id })).text).not.toContain('Screen capture')
    expect(await json(mcp, 'get_captures', { id: older.id })).toEqual({ meeting_id: older.id, title: 'Budget review', captures: [], note: 'No screen captures were taken in this meeting.' })
  })

  it('puts each capture in time order among the lines: before the first, between, at a line\'s start (after it) and after the last', async () => {
    const { mcp, older, add } = withCaptures()
    const first = add(1_000, ['look here'])
    const middle = add(65_000, ['wrong total', 'say "why"\nthen fix'])
    const last = add(90_000, [])
    expect((await call(mcp, 'get_transcript', { id: older.id })).text).toBe([
      `[00:01] [Screen capture #${first.id}: "look here"]`,
      '[00:05] Sam Rivera: Can we keep travel flat?',
      '[01:05] Ann Lee: Travel spend is down a little.',
      `[01:05] [Screen capture #${middle.id}: "wrong total" · "say \\"why\\"\\nthen fix"]`,
      '[01:10] Them: Sure.',
      `[01:30] [Screen capture #${last.id}]`,
    ].join('\n'))
    const lines = await json(mcp, 'get_transcript', { id: older.id, format: 'lines' })
    expect(lines.map((l: { type?: string; text?: string }) => l.type ?? l.text)).toEqual(['capture', 'Can we keep travel flat?', 'Travel spend is down a little.', 'capture', 'Sure.', 'capture'])
    expect(lines[3]).toEqual({ type: 'capture', capture_id: middle.id, at_ms: 65_000, notes: ['wrong total', 'say "why"\nthen fix'], width: 40, height: 30 })
    // left out on request, it is the plain transcript again
    expect((await call(mcp, 'get_transcript', { id: older.id, captures: false })).text).not.toContain('Screen capture')
  })

  it('gives captures in a meeting with nothing said', async () => {
    const r = setup()
    const dir = join(r.dir, 'meetings', r.newer.id, 'captures'); mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'a.png'), png(4, 4))
    const c = r.store.addCapture({ meetingId: r.newer.id, atMs: 3_000, file: 'a.png', notes: [], width: 4, height: 4, createdAt: 1 })
    expect((await call(r.mcp, 'get_transcript', { id: r.newer.id })).text).toBe(`[00:03] [Screen capture #${c.id}]`)
  })

  it("lists a meeting's captures with their image files' paths, and says when a file is gone", async () => {
    const { mcp, older, dir, add } = withCaptures()
    const a = add(1_000, ['look here'], 3024, 1964)
    const b = add(80_000, [])
    const { rmSync } = await import('node:fs'); rmSync(join(dir, 'capture_80000.png'))
    expect(await json(mcp, 'get_captures', { id: older.id })).toEqual({ meeting_id: older.id, title: 'Budget review', captures: [
      { capture_id: a.id, at: '00:01', at_ms: 1_000, notes: ['look here'], width: 3024, height: 1964, path: join(dir, 'capture_1000.png') },
      { capture_id: b.id, at: '01:20', at_ms: 80_000, notes: [], width: 40, height: 30, path: join(dir, 'capture_80000.png'), missing: true },
    ] })
    expect(await call(mcp, 'get_captures', { id: 'nope' })).toMatchObject({ isError: true, text: expect.stringContaining('No meeting') })
  })

  it('sends a small capture as a PNG image as it is', async () => {
    const { mcp, older, dir, add } = withCaptures()
    const c = add(65_000, ['wrong total'])
    const r = await image(mcp, c.id)
    expect(r.isError).toBeUndefined()
    expect(r.content.map((x) => x.type)).toEqual(['text', 'image'])
    expect(JSON.parse(r.content[0].text!)).toEqual({ capture_id: c.id, meeting_id: older.id, at: '01:05', at_ms: 65_000, notes: ['wrong total'], width: 40, height: 30, path: join(dir, 'capture_65000.png') })
    expect(r.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: png(40, 30).toString('base64') })
  })

  it(`makes a big capture at most ${CAPTURE_EDGE} pixels on its longer side, and refuses one it can't make small enough`, async () => {
    const asked: unknown[] = []
    const { mcp, add } = withCaptures({ shrinkImage: (_png, edge, as) => { asked.push([edge, as]); return { data: png(1568, 1018), width: 1568, height: 1018 } } })
    const big = add(1_000, [], 3024, 1964)
    const r = await image(mcp, big.id)
    expect(asked).toEqual([[CAPTURE_EDGE, 'png']])
    expect(JSON.parse(r.content[0].text!)).toMatchObject({ width: 1568, height: 1018, original_width: 3024, original_height: 1964 })
    expect(r.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: png(1568, 1018).toString('base64') })
    // a file over the byte limit is made smaller even when its size says it's small
    const heavy = add(2_000, [], 40, 30, Buffer.alloc(CAPTURE_BYTES + 1))
    asked.length = 0
    await image(mcp, heavy.id)
    expect(asked).toEqual([[CAPTURE_EDGE, 'png']])
    // a PNG still too heavy once made small (a photo, a video frame) goes as a JPEG
    const photo = withCaptures({ shrinkImage: (_png, _edge, as) => (as === 'png' ? { data: Buffer.alloc(CAPTURE_BYTES + 1), width: 1568, height: 1018 } : { data: Buffer.from('jpeg'), width: 1568, height: 1018 }) })
    const p = photo.add(1_000, [], 3024, 1964)
    expect((await image(photo.mcp, p.id)).content[1]).toEqual({ type: 'image', mimeType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') })
    // still too big as either: refused, with the path to open instead
    const huge = withCaptures({ shrinkImage: () => ({ data: Buffer.alloc(CAPTURE_BYTES + 1), width: 1568, height: 1018 }) })
    const h = huge.add(1_000, [], 3024, 1964)
    expect(await image(huge.mcp, h.id)).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringMatching(/too big to send as an image\. Its file is at .*capture_1000\.png\.$/) }] })
    // no way to make it small: refused too
    const none = withCaptures()
    const n = none.add(1_000, [], 3024, 1964)
    expect(await image(none.mcp, n.id)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('too big to send as an image') }] })
  })

  it('refuses an unknown capture, a missing file, and a capture in a trashed meeting', async () => {
    const { mcp, store, older, dir, add } = withCaptures()
    expect(await image(mcp, 999)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('No screen capture 999') }] })
    expect(await image(mcp, '1')).toMatchObject({ isError: true })
    const c = add(1_000, [])
    const { rmSync } = await import('node:fs'); rmSync(join(dir, 'capture_1000.png'))
    expect(await image(mcp, c.id)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('missing') }] })
    const d = add(2_000, [])
    store.trashMeeting(older.id)
    expect(await image(mcp, d.id)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('No meeting') }] })
  })

  it('puts captures in the exported Markdown where they were taken, with the words typed on them and the image', async () => {
    const { mcp, older, dir, add } = withCaptures()
    const c = add(66_000, ['wrong total', 'two\nlines'])
    const md = (await call(mcp, 'export_meeting', { id: older.id })).text
    expect(md).toMatch(/^# Budget review\n/)
    const transcript = md.slice(md.indexOf('## Transcript'))
    expect(transcript).toBe(['## Transcript', '',
      '**You** (0:05)', '', 'Can we keep travel flat?', '', '**Ann Lee** (1:05)', '', 'Travel spend is down a little.', '',
      `**Screen capture #${c.id}** (1:06)`, '', '> wrong total', '', '> two lines', '', `![Screen capture #${c.id} at 1:06](<${join(dir, 'capture_66000.png')}>)`, '',
      '**Them** (1:10)', '', 'Sure.', ''].join('\n'))
  })

  it('is behind the same switch as every other tool', async () => {
    const { mcp, older, add, turn } = withCaptures()
    const c = add(1_000, [])
    turn(false)
    for (const [tool, args] of [['get_captures', { id: older.id }], ['get_capture_image', { capture_id: c.id }]] as const) {
      expect(await call(mcp, tool, args)).toMatchObject({ isError: true, text: expect.stringContaining('Settings, AI apps') })
    }
  })
})
