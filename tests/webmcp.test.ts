import { test } from 'node:test'
import assert from 'node:assert/strict'

// Minimal browser globals so src/store.ts and src/webmcp.ts can load in Node.
const g = globalThis as Record<string, any>
if (!g.window) {
  g.window = {
    addEventListener() {},
    setTimeout() {
      return 0
    },
    clearTimeout() {},
  }
}
if (!g.document) {
  g.document = {
    addEventListener() {},
    hidden: false,
    createElement() {
      return { click() {} }
    },
  }
}

const store = await import('../src/store.ts')
const model = await import('../src/model.ts')
const webmcp = await import('../src/webmcp.ts')

const { blank, clip, end, lengthOf, uid } = model
type Clip = import('../src/model.ts').Clip
type Project = import('../src/model.ts').Project
type ModelContextToolDefinition = import('../src/webmcp.ts').ModelContextToolDefinition
type ModelContext = import('../src/webmcp.ts').ModelContext

function reset(p: Project, selected?: string) {
  store.ui({
    p,
    selected: selected ?? p.clips[0]?.id,
    history: [],
    future: [],
    silencePreview: null,
    ready: false,
  })
  store.clock.time = 0
}

function mockContext() {
  const tools = new Map<string, { def: ModelContextToolDefinition; signal?: AbortSignal }>()
  const calls: { def: ModelContextToolDefinition; options?: { signal?: AbortSignal } }[] = []
  const modelContext: ModelContext = {
    registerTool(def, options) {
      tools.set(def.name, { def, signal: options?.signal })
      calls.push({ def, options })
    },
  }
  return { tools, calls, modelContext }
}

async function run(
  tools: Map<string, { def: ModelContextToolDefinition }>,
  name: string,
  input: Record<string, unknown> = {},
) {
  const entry = tools.get(name)
  assert.ok(entry, 'tool ' + name + ' is registered')
  const result = await entry.def.execute(input)
  const parsed = JSON.parse(result.content[0].text)
  return { result, parsed }
}

async function runError(
  tools: Map<string, { def: ModelContextToolDefinition }>,
  name: string,
  input: Record<string, unknown> = {},
) {
  const { result, parsed } = await run(tools, name, input)
  assert.equal(result.isError, true, name + ' should return isError')
  assert.equal(typeof parsed.error, 'string')
  assert.ok(parsed.error.length > 0)
  return parsed
}

function audioAsset(id = 'a', duration = 10) {
  return {
    id,
    name: id + '.wav',
    type: 'audio' as const,
    duration,
    width: 0,
    height: 0,
    size: 1,
    audio: true,
  }
}

function videoAsset(id = 'v', duration = 10) {
  return {
    id,
    name: id + '.webm',
    type: 'video' as const,
    duration,
    width: 1920,
    height: 1080,
    size: 1,
    audio: true,
  }
}

test('registers all 20 tools with schemas, annotations, and a shared abort signal', () => {
  const mock = mockContext()
  g.document.modelContext = mock.modelContext
  const controller = webmcp.registerCutroomWebMCP()
  assert.ok(controller instanceof AbortController)
  g.document.modelContext = undefined

  const names = [...mock.tools.keys()].sort()
  assert.deepEqual(names, [
    'add_motion_graphic',
    'add_overlay_or_broll',
    'add_sound_effect',
    'add_zoom_keyframes',
    'apply_transition',
    'edit_captions',
    'edit_transaction',
    'enhance_audio',
    'export_project',
    'export_video',
    'generate_captions',
    'get_review_state',
    'get_timeline_state',
    'import_media',
    'remove_pauses',
    'review_note',
    'ripple_delete_range',
    'seek_and_preview',
    'split_and_trim_clip',
    'timeline_version',
  ])
  for (const { def, options } of mock.calls) {
    assert.equal(typeof def.description, 'string')
    assert.ok(def.description.length > 10)
    assert.equal(def.inputSchema.type, 'object')
    assert.equal(typeof def.inputSchema.properties, 'object')
    assert.equal(typeof def.execute, 'function')
    assert.ok(options?.signal instanceof AbortSignal)
    assert.equal(options?.signal, mock.calls[0].options?.signal)
  }
  assert.equal(mock.tools.get('get_timeline_state')!.def.annotations?.readOnlyHint, true)
  assert.equal(mock.tools.get('seek_and_preview')!.def.annotations?.readOnlyHint, true)
  assert.equal(mock.tools.get('export_video')!.def.annotations?.consequentialHint, true)
  assert.equal(mock.tools.get('split_and_trim_clip')!.def.annotations?.readOnlyHint, undefined)

  const shared = mock.calls[0].options!.signal!
  assert.equal(shared.aborted, false)
  controller!.abort()
  assert.equal(shared.aborted, true)
})

test('links an external abort signal and gracefully no-ops without modelContext', () => {
  const mock = mockContext()
  const external = new AbortController()
  const controller = webmcp.registerCutroomWebMCP({
    modelContext: mock.modelContext,
    signal: external.signal,
  })
  assert.ok(controller)
  const shared = mock.calls[0].options!.signal!
  external.abort()
  assert.equal(shared.aborted, true)
  assert.equal(controller!.signal.aborted, true)

  const already = new AbortController()
  already.abort()
  const mock2 = mockContext()
  const controller2 = webmcp.registerCutroomWebMCP({
    modelContext: mock2.modelContext,
    signal: already.signal,
  })
  assert.equal(mock2.calls[0].options!.signal!.aborted, true)
  assert.equal(controller2!.signal.aborted, true)

  g.document.modelContext = undefined
  assert.equal(webmcp.registerCutroomWebMCP(), null)
  assert.equal(webmcp.registerCutroomWebMCP({ modelContext: {} as ModelContext }), null)
  assert.equal(typeof webmcp.useCutroomWebMCP, 'function')
})

test('get_timeline_state returns compact state and optional transcript data', async () => {
  const p = blank('Compact')
  p.assets = [
    { ...videoAsset('v', 5), wave: [1, 2, 3], frames: ['frame-a'], thumb: 'data:image/png;base64,abc' },
    { ...audioAsset('a', 8), wave: [4, 5, 6] },
  ]
  const longText = 'x'.repeat(120)
  const video = clip('video', 0, 5, {
    asset: 'v',
    zoomKeys: [
      { id: 'z1', time: 1, duration: 1, scale: 2, x: 0.5, y: 0.5 },
      { id: 'z2', time: 3, duration: 1, scale: 1.5, x: 0.5, y: 0.5 },
    ],
    fadeIn: 0.2,
    fadeOut: 0.3,
    words: [
      { text: 'Hello', start: 0.1, end: 0.4 },
      { text: 'world', start: 0.5, end: 0.9 },
    ],
  })
  const caption = clip('titles', 0, 2, {
    text: 'Small caption',
    caption: true,
    edited: true,
  })
  const title = clip('titles', 2, 3, { text: longText })
  p.clips = [video, caption, title]
  p.tracks[0].locked = true
  p.tracks[1].muted = true
  p.tracks[2].solo = true
  reset(p, video.id)
  store.clock.time = 1.5
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })

  const { result, parsed } = await run(mock.tools, 'get_timeline_state')
  assert.equal(result.isError, undefined)
  assert.equal(parsed.name, 'Compact')
  assert.equal(parsed.duration, 5)
  assert.equal(parsed.fps, 30)
  assert.equal(parsed.ratio, '16:9')
  assert.deepEqual(parsed.size, model.dimensions('16:9'))
  assert.equal(parsed.playheadSec, 1.5)
  assert.equal(parsed.selectedClipId, video.id)
  assert.equal(parsed.tracks.length, 3)
  assert.deepEqual(parsed.tracks[0], {
    id: 'titles',
    name: 'Text 1',
    type: 'text',
    muted: false,
    solo: false,
    locked: true,
    hidden: false,
    autoDuck: false,
  })
  assert.equal(parsed.tracks[1].muted, true)
  assert.equal(parsed.tracks[2].solo, true)
  assert.equal(parsed.assets.length, 2)
  for (const asset of parsed.assets) {
    assert.deepEqual(Object.keys(asset).sort(), ['audio', 'duration', 'id', 'name', 'type'])
  }
  const outVideo = parsed.clips.find((c: any) => c.id === video.id)
  assert.equal(outVideo.trackId, 'video')
  assert.equal(outVideo.assetId, 'v')
  assert.equal(outVideo.name, 'v.webm')
  assert.equal(outVideo.zoomKeysCount, 2)
  assert.equal(outVideo.fadeIn, 0.2)
  assert.equal(outVideo.fadeOut, 0.3)
  assert.equal(outVideo.caption, false)
  assert.equal('keys' in outVideo, false)
  const outTitle = parsed.clips.find((c: any) => c.id === title.id)
  assert.equal(outTitle.text.length, 60)
  assert.equal(parsed.captions, undefined)
  assert.equal(parsed.transcripts, undefined)
  assert.ok(result.content[0].text.length < 2500, 'compact payload stays small')

  const full = await run(mock.tools, 'get_timeline_state', { includeTranscript: true })
  assert.equal(full.parsed.captions.length, 1)
  assert.deepEqual(full.parsed.captions[0], {
    id: caption.id,
    start: 0,
    end: 2,
    text: 'Small caption',
    edited: true,
  })
  assert.equal(full.parsed.transcripts.length, 1)
  assert.equal(full.parsed.transcripts[0].clipId, video.id)
  assert.deepEqual(full.parsed.transcripts[0].words[0], {
    index: 0,
    text: 'Hello',
    start: 0.1,
    end: 0.4,
  })
  assert.equal(full.parsed.transcripts[0].words[1].index, 1)
})

test('split_and_trim_clip splits, trims, ripples, and validates inputs', async () => {
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })

  // Split into two fresh clips.
  const p = blank('Split')
  const original = clip('video', 0, 10)
  p.clips = [original]
  reset(p)
  {
    const { parsed } = await run(mock.tools, 'split_and_trim_clip', {
      clipId: original.id,
      splitAt: 4,
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.clipIds.length, 2)
    assert.equal(parsed.duration, 10)
    const clips = store.state().p.clips
    assert.equal(clips.length, 2)
    assert.deepEqual(
      clips.map((c) => [c.start, c.duration]).sort((a, b) => a[0] - b[0]),
      [
        [0, 4],
        [4, 6],
      ],
    )
    assert.deepEqual(new Set(clips.map((c) => c.id)), new Set(parsed.clipIds))
    assert.equal(
      clips.some((c) => c.id === original.id),
      false,
    )
  }

  // Trim without ripple.
  {
    const p2 = blank('Trim')
    const c = clip('video', 2, 6, { offset: 1 })
    p2.clips = [c]
    reset(p2)
    const { parsed } = await run(mock.tools, 'split_and_trim_clip', {
      clipId: c.id,
      trimStart: 1,
      trimEnd: 1,
    })
    assert.deepEqual(parsed.clipIds, [c.id])
    assert.equal(parsed.duration, 7)
    const out = store.state().p.clips[0]
    assert.equal(out.id, c.id)
    assert.equal(out.start, 3)
    assert.equal(out.duration, 4)
  }

  // Trim end with ripple shifts later clips left.
  {
    const p3 = blank('Ripple trim')
    const a = clip('video', 0, 5)
    const b = clip('video', 5, 5)
    p3.clips = [a, b]
    reset(p3)
    const { parsed } = await run(mock.tools, 'split_and_trim_clip', {
      clipId: a.id,
      trimEnd: 1,
      ripple: true,
    })
    assert.equal(parsed.duration, 9)
    const out = store.state().p.clips
    const oa = out.find((c) => c.id === a.id)!
    const ob = out.find((c) => c.id === b.id)!
    assert.equal(oa.duration, 4)
    assert.equal(ob.start, 4)
  }

  // Trim start with ripple closes the gap.
  {
    const p4 = blank('Ripple start')
    const a = clip('video', 0, 5)
    const b = clip('video', 5, 5)
    p4.clips = [a, b]
    reset(p4)
    const { parsed } = await run(mock.tools, 'split_and_trim_clip', {
      clipId: a.id,
      trimStart: 1,
      ripple: true,
    })
    assert.equal(parsed.duration, 9)
    const out = store.state().p.clips
    const oa = out.find((c) => c.id === a.id)!
    const ob = out.find((c) => c.id === b.id)!
    assert.equal(oa.start, 0)
    assert.equal(oa.duration, 4)
    assert.equal(ob.start, 4)
  }

  // Split re-projects captions when the clip has words.
  {
    const p5 = blank('Split words')
    const c = clip('video', 0, 6, {
      words: [
        { text: 'alpha', start: 0.2, end: 0.6 },
        { text: 'beta', start: 0.8, end: 1.2 },
      ],
    })
    p5.clips = [c]
    reset(p5)
    const { parsed } = await run(mock.tools, 'split_and_trim_clip', {
      clipId: c.id,
      splitAt: 1.5,
    })
    assert.equal(parsed.clipIds.length, 2)
    assert.ok(store.state().p.clips.some((x) => x.autoCaption && x.text === 'alpha beta'))
  }

  // Error paths.
  {
    const p6 = blank('Errors')
    const lockedTrack = { id: 'locked', name: 'Locked', type: 'video' as const, locked: true }
    p6.tracks.push(lockedTrack)
    const c = clip('video', 0, 5)
    const locked = clip('locked', 0, 5)
    p6.clips = [c, locked]
    reset(p6)
    await runError(mock.tools, 'split_and_trim_clip', { clipId: 'missing' })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: locked.id })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: c.id, splitAt: 0 })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: c.id, splitAt: 5 })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: c.id, trimStart: -1 })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: c.id, trimEnd: -1 })
    await runError(mock.tools, 'split_and_trim_clip', { clipId: c.id, trimStart: 3, trimEnd: 2 })
    await runError(mock.tools, 'split_and_trim_clip', {})
  }
})

test('ripple_delete_range ripples unlocked clips, preserves locked tracks, and validates ranges', async () => {
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })
  const p = blank('Ripple delete')
  p.tracks.push({ id: 'locked', name: 'Locked', type: 'video', locked: true })
  const a = clip('video', 0, 5)
  const b = clip('video', 5, 5)
  const locked = clip('locked', 2, 6)
  p.clips = [a, b, locked]
  reset(p)
  const { parsed } = await run(mock.tools, 'ripple_delete_range', {
    startSec: 2,
    endSec: 4,
  })
  assert.equal(parsed.ok, true)
  assert.equal(parsed.removedSec, 2)
  assert.equal(parsed.duration, 8)
  const out = store.state().p.clips
  const outLocked = out.find((c) => c.id === locked.id)!
  assert.deepEqual([outLocked.start, outLocked.duration], [2, 6])
  const outB = out.find((c) => c.id === b.id)!
  assert.equal(outB.start, 3)
  assert.equal(lengthOf(store.state().p), 8)

  // Affected transcripts rebuild captions.
  const p2 = blank('Transcript')
  const speech = clip('video', 0, 6, {
    words: [
      { text: 'one', start: 0.1, end: 0.4 },
      { text: 'two', start: 0.6, end: 0.9 },
      { text: 'three', start: 2.5, end: 2.9 },
    ],
  })
  p2.clips = [speech]
  reset(p2)
  const cut = await run(mock.tools, 'ripple_delete_range', { startSec: 1, endSec: 2 })
  assert.equal(cut.parsed.ok, true)
  assert.ok(store.state().p.clips.some((c) => c.autoCaption && c.text?.includes('one two')))

  await runError(mock.tools, 'ripple_delete_range', { startSec: 2, endSec: 2 })
  await runError(mock.tools, 'ripple_delete_range', { startSec: 3, endSec: 1 })
  await runError(mock.tools, 'ripple_delete_range', { startSec: -1, endSec: 2 })
  await runError(mock.tools, 'ripple_delete_range', { startSec: 'a', endSec: 2 })
})

test('remove_pauses applies padding, clamps ranges, clears preview, and validates audio', async () => {
  const mock = mockContext()
  let seenOpts: { thresholdDb: number; minPauseSec: number } | undefined
  let seenClipId: string | undefined
  let detectorResult: [number, number][] = [
    [0, 0.1],
    [2, 3],
    [9.95, 10.2],
  ]
  webmcp.registerCutroomWebMCP({
    modelContext: mock.modelContext,
    runPauseDetector: async (c, opts) => {
      seenClipId = c.id
      seenOpts = opts
      return detectorResult
    },
  })
  const p = blank('Pauses')
  p.assets = [audioAsset('a', 10)]
  const c = clip('audio', 0, 10, { asset: 'a' })
  p.clips = [c]
  reset(p)
  store.ui({
    silencePreview: {
      clipId: c.id,
      rawRanges: [[1, 2]],
      ranges: [[1.1, 1.9]],
      paddingMs: 100,
      offset: 0,
      duration: 10,
      speed: 1,
      reverse: false,
    },
  })
  const { parsed } = await run(mock.tools, 'remove_pauses', { clipId: c.id })
  assert.equal(seenClipId, c.id)
  assert.deepEqual(seenOpts, { thresholdDb: -38, minPauseSec: 0.5 })
  assert.equal(parsed.ok, true)
  // Padding 0.1 removes [0.1, 0], [2.1, 2.9] and [10.05, 10]; only [2.1, 2.9] remains.
  assert.equal(parsed.pausesRemoved, 1)
  assert.ok(Math.abs(parsed.secondsCut - 0.8) < 1e-9)
  assert.ok(Math.abs(parsed.duration - 9.2) < 1e-9)
  assert.equal(store.state().silencePreview, null)
  assert.equal(lengthOf(store.state().p), parsed.duration)

  // Custom options are forwarded; no valid pauses leaves the timeline unchanged.
  detectorResult = [[0, 0.05]]
  const p2 = blank('No pauses')
  p2.assets = [audioAsset('a', 5)]
  const c2 = clip('audio', 0, 5, { asset: 'a' })
  p2.clips = [c2]
  reset(p2)
  const none = await run(mock.tools, 'remove_pauses', {
    clipId: c2.id,
    minPauseSec: 0.25,
    thresholdDb: -30,
    paddingMs: 50,
  })
  assert.deepEqual(seenOpts, { thresholdDb: -30, minPauseSec: 0.25 })
  assert.equal(none.parsed.pausesRemoved, 0)
  assert.equal(none.parsed.secondsCut, 0)
  assert.equal(none.parsed.duration, 5)

  // Error paths: locked track, no audio, frozen clip, missing clip.
  const p3 = blank('Errors')
  p3.tracks.push({ id: 'locked', name: 'Locked', type: 'audio', locked: true })
  p3.assets = [audioAsset('a', 5)]
  const silent = clip('video', 0, 5, { asset: 'missing' })
  const locked = clip('locked', 0, 5, { asset: 'a' })
  const frozen = clip('audio', 0, 5, { asset: 'a', freeze: 1 })
  p3.clips = [silent, locked, frozen]
  reset(p3)
  await runError(mock.tools, 'remove_pauses', { clipId: 'missing' })
  await runError(mock.tools, 'remove_pauses', { clipId: locked.id })
  await runError(mock.tools, 'remove_pauses', { clipId: silent.id })
  await runError(mock.tools, 'remove_pauses', { clipId: frozen.id })
})

test('edit_captions updates text, deletes words, styles unlocked captions, and validates input', async () => {
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })

  // update_text
  {
    const p = blank('Text')
    const cue = clip('titles', 0, 2, {
      text: 'Old text',
      caption: true,
      wordStyle: true,
      words: [{ text: 'Old', start: 0, end: 1 }],
    })
    p.clips = [cue]
    reset(p)
    const { parsed } = await run(mock.tools, 'edit_captions', {
      action: 'update_text',
      clipId: cue.id,
      text: 'New text',
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.clipId, cue.id)
    assert.equal(parsed.text, 'New text')
    assert.equal(parsed.edited, true)
    const out = store.state().p.clips[0]
    assert.equal(out.text, 'New text')
    assert.equal(out.edited, true)
    assert.equal(out.words, undefined)
    assert.equal(out.wordStyle, false)
  }

  // delete_words
  {
    const p = blank('Words')
    const speech = clip('video', 1, 5, {
      words: [
        { text: 'keep', start: 0.5, end: 1 },
        { text: 'drop', start: 2, end: 2.5 },
        { text: 'also', start: 3, end: 3.5 },
      ],
    })
    p.clips = [speech]
    reset(p)
    const { parsed } = await run(mock.tools, 'edit_captions', {
      action: 'delete_words',
      clipId: speech.id,
      wordIndices: [1],
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.deletedWords, 1)
    assert.ok(Math.abs(parsed.duration - 5.5) < 1e-9)
    const auto = store.state().p.clips.filter((c) => c.autoCaption)
    assert.equal(auto.length, 2)
    assert.equal(
      auto.some((c) => c.text?.includes('drop')),
      false,
    )
    assert.ok(auto.some((c) => c.text?.includes('keep')))
    assert.ok(auto.some((c) => c.text?.includes('also')))
  }

  // style_all skips locked caption tracks.
  {
    const p = blank('Styles')
    p.tracks.push({ id: 'locked', name: 'Locked', type: 'text', locked: true })
    const source = clip('titles', 0, 2, { text: 'Source', caption: true })
    const other = clip('titles', 2, 2, { text: 'Other', caption: true })
    const locked = clip('locked', 0, 2, { text: 'Locked', caption: true })
    p.clips = [source, other, locked]
    reset(p)
    const { parsed } = await run(mock.tools, 'edit_captions', {
      action: 'style_all',
      style: {
        font: 'Anton',
        size: 64,
        color: '#ff0000',
        pill: true,
        align: 'left',
        captionPreset: 'pop',
        highlightColor: '#00ff00',
      },
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.styledCount, 2)
    const out = store.state().p.clips
    const outSource = out.find((c) => c.id === source.id)!
    const outOther = out.find((c) => c.id === other.id)!
    const outLocked = out.find((c) => c.id === locked.id)!
    assert.equal(outSource.font, 'Anton')
    assert.equal(outSource.size, 64)
    assert.equal(outSource.captionPreset, 'pop')
    assert.equal(outOther.font, 'Anton')
    assert.equal(outOther.color, '#ff0000')
    assert.equal(outOther.align, 'left')
    assert.equal(outLocked.font, locked.font)
    assert.equal(outLocked.size, locked.size)
    assert.equal(outLocked.pill, false)
  }

  // style_all with explicit clipId base.
  {
    const p = blank('Base style')
    const base = clip('titles', 0, 2, { text: 'Base', caption: true, font: 'Georgia', size: 50 })
    const other = clip('titles', 2, 2, { text: 'Other', caption: true })
    p.clips = [base, other]
    reset(p)
    const { parsed } = await run(mock.tools, 'edit_captions', {
      action: 'style_all',
      clipId: base.id,
      style: { color: '#123456' },
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.styledCount, 2)
    const out = store.state().p.clips
    assert.equal(out[1].color, '#123456')
    assert.equal(out[1].font, 'Georgia')
  }

  // Error paths.
  {
    const p = blank('Errors')
    p.tracks.push({ id: 'locked', name: 'Locked', type: 'text', locked: true })
    const cue = clip('locked', 0, 2, { text: 'Locked', caption: true })
    const speech = clip('video', 0, 4, {
      words: [{ text: 'hi', start: 0, end: 1 }],
    })
    p.clips = [cue, speech]
    reset(p)
    await runError(mock.tools, 'edit_captions', { action: 'update_text', clipId: cue.id, text: 'x' })
    await runError(mock.tools, 'edit_captions', { action: 'update_text', clipId: 'missing', text: 'x' })
    await runError(mock.tools, 'edit_captions', { action: 'update_text', clipId: speech.id })
    await runError(mock.tools, 'edit_captions', {
      action: 'delete_words',
      clipId: speech.id,
      wordIndices: [],
    })
    await runError(mock.tools, 'edit_captions', {
      action: 'delete_words',
      clipId: speech.id,
      wordIndices: [5],
    })
    await runError(mock.tools, 'edit_captions', {
      action: 'delete_words',
      clipId: speech.id,
      wordIndices: [0.5],
    })
    await runError(mock.tools, 'edit_captions', { action: 'style_all', style: {} })
    await runError(mock.tools, 'edit_captions', {
      action: 'style_all',
      style: { align: 'justify' },
    })
    await runError(mock.tools, 'edit_captions', { action: 'unknown' })
    await runError(mock.tools, 'edit_captions', {})
  }
})

test('add_overlay_or_broll places text and asset clips with motion presets and validates tracks', async () => {
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })

  // Text overlay with fade preset on the existing text track.
  {
    const p = blank('Overlay')
    reset(p)
    const { parsed } = await run(mock.tools, 'add_overlay_or_broll', {
      text: 'Hello overlay',
      start: 1,
      duration: 3,
      motionPreset: 'fade',
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.start, 1)
    assert.equal(parsed.duration, 3)
    assert.equal(parsed.trackId, 'titles')
    const out = store.state().p.clips.find((c) => c.id === parsed.clipId)!
    assert.ok(out)
    assert.equal(out.text, 'Hello overlay')
    assert.equal(out.transition, 'Dissolve')
    assert.equal(store.state().selected, parsed.clipId)
  }

  // Asset b-roll with slide-up preset, explicit track.
  {
    const p = blank('B-roll')
    p.assets = [videoAsset('v', 10)]
    reset(p)
    const { parsed } = await run(mock.tools, 'add_overlay_or_broll', {
      assetId: 'v',
      trackId: 'video',
      start: 2,
      duration: 4,
      motionPreset: 'slide-up',
    })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.trackId, 'video')
    const out = store.state().p.clips.find((c) => c.id === parsed.clipId)!
    assert.equal(out.asset, 'v')
    assert.equal(out.transition, 'Slide up')
  }

  // Creates a new track when no unlocked matching track exists.
  {
    const p = blank('New track')
    p.assets = [videoAsset('v', 10)]
    p.tracks = p.tracks.map((t) => (t.type === 'video' ? { ...t, locked: true } : t))
    reset(p)
    const before = p.tracks.length
    const { parsed } = await run(mock.tools, 'add_overlay_or_broll', {
      assetId: 'v',
      start: 0,
      duration: 2,
      motionPreset: 'zoom',
    })
    assert.equal(parsed.ok, true)
    assert.equal(store.state().p.tracks.length, before + 1)
    const track = store.state().p.tracks.find((t) => t.id === parsed.trackId)!
    assert.equal(track.type, 'video')
    assert.equal(track.locked, undefined)
    const out = store.state().p.clips.find((c) => c.id === parsed.clipId)!
    assert.equal(out.transition, 'Zoom')
  }

  // Error paths.
  {
    const p = blank('Errors')
    p.assets = [videoAsset('v', 5)]
    p.tracks.push({ id: 'locked', name: 'Locked', type: 'video', locked: true })
    reset(p)
    await runError(mock.tools, 'add_overlay_or_broll', {
      assetId: 'missing',
      start: 0,
      duration: 2,
    })
    await runError(mock.tools, 'add_overlay_or_broll', { start: 0, duration: 2 })
    await runError(mock.tools, 'add_overlay_or_broll', {
      text: 'x',
      start: -1,
      duration: 2,
    })
    await runError(mock.tools, 'add_overlay_or_broll', {
      text: 'x',
      start: 0,
      duration: 0,
    })
    await runError(mock.tools, 'add_overlay_or_broll', {
      text: 'x',
      start: 0,
      duration: 2,
      motionPreset: 'spin',
    })
    await runError(mock.tools, 'add_overlay_or_broll', {
      assetId: 'v',
      trackId: 'locked',
      start: 0,
      duration: 2,
    })
    await runError(mock.tools, 'add_overlay_or_broll', {
      assetId: 'v',
      trackId: 'titles',
      start: 0,
      duration: 2,
    })
    await runError(mock.tools, 'add_overlay_or_broll', {
      assetId: 'v',
      trackId: 'missing',
      start: 0,
      duration: 2,
    })
  }
})

test('seek_and_preview clamps the playhead and updates the clock', async () => {
  const mock = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext: mock.modelContext })
  const p = blank('Seek')
  p.clips = [clip('video', 0, 10)]
  reset(p)
  const inside = await run(mock.tools, 'seek_and_preview', { timeSec: 4 })
  assert.deepEqual(inside.parsed, { ok: true, playheadSec: 4, duration: 10 })
  assert.equal(store.clock.time, 4)
  const start = await run(mock.tools, 'seek_and_preview', { timeSec: -5 })
  assert.deepEqual(start.parsed, { ok: true, playheadSec: 0, duration: 10 })
  const beyond = await run(mock.tools, 'seek_and_preview', { timeSec: 99 })
  assert.deepEqual(beyond.parsed, { ok: true, playheadSec: 10, duration: 10 })
  await runError(mock.tools, 'seek_and_preview', { timeSec: Number.NaN })
  await runError(mock.tools, 'seek_and_preview', { timeSec: 'five' })
  await runError(mock.tools, 'seek_and_preview', {})
})

test('export_video maps format and quality, calls injected export, and rejects empty projects', async () => {
  const mock = mockContext()
  const calls: { project: Project; settings: import('../src/model.ts').Settings }[] = []
  let shouldFail = false
  webmcp.registerCutroomWebMCP({
    modelContext: mock.modelContext,
    runExport: async (project, settings) => {
      calls.push({ project, settings })
      if (shouldFail) throw new Error('Encoder exploded')
      return { filename: 'out.' + settings.format, bytes: 1234 }
    },
  })
  const p = blank('Export')
  p.clips = [clip('video', 0, 5)]
  reset(p)

  const high = await run(mock.tools, 'export_video', { format: 'webm', quality: 'high' })
  assert.deepEqual(high.parsed, {
    ok: true,
    format: 'webm',
    quality: 'high',
    filename: 'out.webm',
    bytes: 1234,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].project.id, p.id)
  assert.deepEqual(calls[0].settings, { format: 'webm', quality: 1.5, resolution: 1080, fps: 30 })

  const defaults = await run(mock.tools, 'export_video')
  assert.equal(defaults.parsed.format, 'mp4')
  assert.equal(defaults.parsed.quality, 'medium')
  assert.equal(calls[1].settings.quality, 1)

  const low = await run(mock.tools, 'export_video', { format: 'wav', quality: 'low' })
  assert.equal(low.parsed.format, 'wav')
  assert.equal(low.parsed.quality, 'low')
  assert.equal(calls[2].settings.format, 'wav')
  assert.equal(calls[2].settings.quality, 0.5)

  shouldFail = true
  const failed = await runError(mock.tools, 'export_video', { format: 'mp4' })
  assert.equal(failed.error, 'Encoder exploded')

  const empty = blank('Empty')
  reset(empty)
  const before = calls.length
  await runError(mock.tools, 'export_video')
  assert.equal(calls.length, before)
  await runError(mock.tools, 'export_video', { format: 'avi' })
  await runError(mock.tools, 'export_video', { quality: 'ultra' })
})

test('production edits use clip-local timing, respect locks and support undo', async () => {
  const p = blank('production')
  p.assets = [videoAsset('v', 8)]
  const c = clip('video', 2, 5, { asset: 'v', offset: 1 })
  p.clips = [c]
  reset(p)
  const { tools, modelContext } = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext })
  const clipId = c.id
  const key = { time: 1, duration: 2, x: 0.2, y: 0.7, scale: 2 }
  await runError(tools, 'add_zoom_keyframes', { clipId, keyframes: [key, { ...key, time: 4 }] })
  assert.equal(store.state().p, p)
  await run(tools, 'add_zoom_keyframes', { clipId, keyframes: [key] })
  assert.equal(store.state().p.clips[0].zoomKeys?.[0].scale, 2)
  const versions = store.state().p.versions
  store.undo()
  assert.deepEqual(store.state().p.clips, p.clips)
  assert.equal(store.state().p.versions, versions)
  await run(tools, 'apply_transition', { clipId, transition: 'Wipe', duration: 0.2 })
  assert.equal(store.state().p.clips[0].transition, 'Wipe')
  await runError(tools, 'generate_captions', { clipId, words: [{ text: 'hi', start: 2, end: 1 }] })
  await run(tools, 'generate_captions', { clipId, words: [{ text: 'hi', start: 1, end: 2 }] })
  assert.equal(store.state().p.clips.find((x) => x.caption)?.start, 3)
  await run(tools, 'add_motion_graphic', { start: 1, duration: 2, text: 'Hello', motion: 'rise' })
  assert.equal(store.state().p.clips.at(-1)?.keys.y?.length, 2)
  reset({ ...p, tracks: p.tracks.map((t) => ({ ...t, locked: true })) })
  for (const name of ['enhance_audio', 'apply_transition', 'add_zoom_keyframes', 'generate_captions']) {
    await runError(tools, name, { clipId, transition: 'Zoom', keyframes: [key] })
  }
})

test('archive round trip keeps edits and media, assigns fresh IDs and rejects truncation', async () => {
  const { packProject, unpackProject } = await import('../src/engine/archive.ts')
  const p = blank('archive')
  p.assets = [{ ...videoAsset('video', 8), url: 'data:video/mp4;base64,AQID' }]
  p.clips = [clip('video', 0, 3, { asset: 'video', transition: 'Wipe' })]
  const file = await packProject(p)
  const stored = new Map<string, Blob>()
  const write = async (id: string, b: Blob) => {
    stored.set(id, b)
  }
  await assert.rejects(unpackProject(file.slice(0, -1), write))
  assert.equal(stored.size, 0)
  const restored = await unpackProject(file, write)
  assert.notEqual(restored.id, p.id)
  assert.equal(restored.assets[0].url, undefined)
  assert.notEqual(restored.assets[0].id, 'video')
  assert.equal(restored.clips[0].asset, restored.assets[0].id)
  assert.equal(restored.clips[0].transition, 'Wipe')
  assert.equal(stored.get(restored.assets[0].id)?.size, 3)
})

test('transaction isolates invalid and stale work; accepted batches undo together and restore across edits', async () => {
  const { decide, revision } = await import('../src/review.ts')
  const p = blank('test')
  const c = clip('video', 0, 6, { asset: 'v' })
  p.assets = [videoAsset('v', 6)]
  p.clips = [c]
  reset(p)
  const { tools, modelContext } = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext })
  const steps = [
    { tool: 'apply_transition', args: { clipId: c.id, transition: 'Wipe' } },
    { tool: 'add_sound_effect', args: { name: 'Click', start: 1 } },
  ]
  const cmd = { label: 'Click and wipe', revision: revision(p), steps }
  await runError(tools, 'edit_transaction', {
    ...cmd,
    steps: [...steps, { tool: 'export_project', args: {} }],
  })
  await runError(tools, 'edit_transaction', {
    ...cmd,
    steps: [...steps, { tool: 'add_sound_effect', args: { name: 'Missing', start: 2 } }],
  })
  assert.equal(store.state().p, p)
  assert.equal(store.state().history.length, 0)
  const { parsed } = await run(tools, 'edit_transaction', cmd)
  assert.equal(store.state().p, p)
  assert.equal(store.state().proposal?.draft.clips.length, 2)
  store.edit({ bg: '#abcdef' })
  assert.throws(() => decide(parsed.proposalId, true), /changed/)
  decide(parsed.proposalId, false)
  await runError(tools, 'edit_transaction', cmd)
  const result = await run(tools, 'edit_transaction', { ...cmd, revision: revision(store.state().p) })
  const rollbackId = decide(result.parsed.proposalId, true)
  const review = await run(tools, 'get_review_state', { sinceVersion: rollbackId })
  assert.equal(review.parsed.lastDecision.accepted, true)
  assert.equal(review.parsed.lastDecision.id, result.parsed.proposalId)
  assert.equal(review.parsed.changes.clips.added.length, 1)
  assert.deepEqual(review.parsed.changes.clips.changed[0].fields, ['transition', 'transitionTime'])
  assert.equal(store.state().p.clips.length, 2)
  assert.equal(store.state().p.clips[0].transition, 'Wipe')
  assert.equal(store.state().history.length, 2)
  store.undo()
  assert.equal(store.state().p.clips.length, 1)
  assert.equal(store.state().p.clips[0].transition, 'None')
  store.undo(true)
  await run(tools, 'timeline_version', { restoreId: rollbackId, revision: revision(store.state().p) })
  assert.equal(store.state().p.clips.length, 1)
  assert.equal(store.state().p.bg, '#abcdef')
  assert.equal(store.state().p.versions?.length, 2)
})

test('notes follow the source through a ripple and survive undo', async () => {
  const { postNote, notePosition, resolveNote } = await import('../src/review.ts')
  const p = blank('notes')
  p.assets = [videoAsset('v', 9)]
  p.clips = [clip('video', 0, 9, { asset: 'v' })]
  reset(p)
  const note = postNote('Later', 6)
  const { tools, modelContext } = mockContext()
  webmcp.registerCutroomWebMCP({ modelContext })
  await run(tools, 'ripple_delete_range', { startSec: 1, endSec: 3 })
  assert.equal(notePosition(store.state().p, note), 4)
  resolveNote(note.id, true)
  store.undo()
  assert.equal(notePosition(store.state().p, note), 6)
  assert.equal(store.state().p.notes?.[0].resolved, true)
})

test('local assistant cannot choose arbitrary tools or override the selected clip', async () => {
  const { planSteps } = await import('../src/assistant.ts')
  const c = clip('video', 10, 5)
  assert.throws(() => planSteps([{ action: 'export_video' }], c, 10))
  const [step] = planSteps([{ action: 'zoom', clipId: 'other', at: 12 }], c, 10)
  assert.deepEqual(step.args, {
    clipId: c.id,
    keyframes: [{ time: 2, duration: 2, scale: 1.5, x: 0.5, y: 0.5 }],
  })
})

test('all built-in sounds have playable sample lengths, nonempty waveforms and stable identifiers', async () => {
  const { sounds } = await import('../src/demo.ts')
  const { readFileSync } = await import('node:fs')
  assert.equal(new Set(sounds.map((s) => s.id)).size, 25)
  for (const a of sounds) {
    const wav = readFileSync('public' + a.url)
    assert.equal(wav.readUInt32LE(40), wav.length - 44)
    assert.equal((wav.length - 44) / wav.readUInt32LE(28), a.duration)
    assert.ok(Math.max(...a.wave!) > 0.05, a.name)
  }
})
test('archive remaps pinned sources and version clips alongside media', async () => {
  const { packProject, unpackProject } = await import('../src/engine/archive.ts')
  const { checkpoint, postNote, notePosition } = await import('../src/review.ts')
  const p = blank('backup')
  p.assets = [{ ...videoAsset('v', 6), url: 'data:video/mp4;base64,AQID' }]
  p.clips = [clip('video', 0, 6, { asset: 'v' })]
  reset(p)
  postNote('Zoom', 2)
  checkpoint('Start')
  const restored = await unpackProject(await packProject(store.state().p), async () => {})
  assert.equal(restored.versions![0].timeline.clips[0].asset, restored.assets[0].id)
  assert.equal(notePosition(restored, restored.notes![0]), 2)
})

test('paired sessions can read editor metadata and stage proposals but cannot directly edit or export', async () => {
  const { agentCall, pairingParts } = await import('../src/agent.ts')
  const p = blank('Private review')
  const c = clip('video', 0, 5, { asset: 'v', x: 22 })
  p.assets = [{ ...videoAsset('v', 5), url: 'data:video/mp4;base64,never-share' }]
  p.clips = [c]
  p.markers = [2]
  reset(p)
  const controller = new AbortController()
  const run = (method: string, args: Record<string, unknown> = {}) =>
    agentCall(method, args, false, controller.signal)
  const snap = await run('snapshot')
  assert.equal(snap.timeline.clips[0].x, 22)
  assert.deepEqual(snap.timeline.markers, [2])
  assert.ok(!JSON.stringify(snap).includes('never-share'))
  assert.throws(() => pairingParts('http://example.com/'), /complete pairing code/)
  assert.throws(() => pairingParts('65536-' + 'A'.repeat(22)))
  for (const method of [
    'export_project',
    'import_media',
    'timeline_version',
    'edit_transaction',
    'resolve',
    'frame',
  ])
    await assert.rejects(run(method))
  const { revision } = snap.review
  const args = {
    revision,
    propose: false,
    label: 'Zoom',
    steps: [{ tool: 'apply_transition', args: { clipId: c.id, transition: 'Wipe' } }],
  }
  await assert.rejects(run('propose', { ...args, steps: [{ tool: 'export_video', args: {} }] }))
  const q = await run('propose', args)
  assert.equal(q.proposalId, store.state().proposal?.id)
  assert.equal(store.state().p, p)
  assert.equal(store.state().proposal?.draft.clips[0].transition, 'Wipe')
  await assert.rejects(run('note', { revision, text: 'stale', time: 0 }))
  store.ui({ proposal: undefined })
  await run('note', { revision, text: 'Here', time: 1 })
  assert.equal(store.state().p.notes?.[0].author, 'Agent')
  await assert.rejects(run('propose', args), /changed/)
  controller.abort()
  await assert.rejects(run('snapshot'))
})

test('disconnect cancels asynchronous draft publication', async () => {
  const p = blank('Cancel')
  const c = clip('video', 0, 3, { asset: 'v' })
  p.assets = [videoAsset('v', 3)]
  p.clips = [c]
  reset(p)
  const controller = new AbortController()
  const { revision } = await import('../src/review.ts')
  await assert.rejects(
    webmcp.transaction('Clean up', [{ tool: 'remove_pauses', args: { clipId: c.id } }], revision(p), true, {
      signal: controller.signal,
      runPauseDetector: async () => {
        controller.abort()
        return [[0, 1]]
      },
    }),
  )
  assert.equal(store.state().p, p)
  assert.equal(store.state().proposal, undefined)
})

test('local command fallback is all-or-nothing and keeps times and sound names', async () => {
  const { quickPlan, planSteps } = await import('../src/assistant.ts')
  assert.deepEqual(quickPlan('Please put a Pop sound effect at 4 seconds'), [
    { action: 'sound', name: 'Pop', at: 4 },
  ])
  assert.deepEqual(quickPlan("don't zoom in"), [])
  assert.deepEqual(quickPlan('zoom in and send an email'), [])
  const steps = planSteps(quickPlan('zoom in 2x for 3 seconds and add a click'), clip('video', 2, 8), 4)
  assert.deepEqual(
    steps.map((x) => x.tool),
    ['add_zoom_keyframes', 'add_sound_effect'],
  )
  assert.equal(steps[1].args.start, 4)
})
test('visual diff distinguishes new captions, removed titles and changed effects', async () => {
  const { diffClips } = await import('../src/diff.ts')
  const p = blank('diff'),
    v = clip('video', 0, 6),
    title = clip('titles', 1, 2, { text: 'Intro' })
  p.clips = [v, title]
  const changes = diffClips(p, {
    ...p,
    clips: [{ ...v, look: 'Noir' }, clip('titles', 3, 1, { caption: true, text: 'Hello' })],
  })
  assert.deepEqual(
    changes.map((c) => c.kind),
    ['changed', 'removed', 'added'],
  )
  assert.deepEqual(changes[0].fields, ['look'])
  assert.match(changes[0].details[0], /Original → Noir/)
  assert.match(changes[2].label, /Caption/)
  assert.deepEqual(diffClips(p, structuredClone(p)), [])
})
test('continuous mode ignores historical notes, replies and repeats, and targets the pinned clip', async () => {
  const { watchNotes, noteRequest } = await import('../src/collaboration.ts')
  const { postNote, resolveNote } = await import('../src/review.ts')
  const p = blank('notes')
  p.clips = [clip('video', 0, 6, { asset: 'v' })]
  reset(p)
  postNote('old', 1)
  const ids: string[] = []
  const stop = watchNotes((id) => ids.push(id))
  const n = postNote('zoom in', 2)
  postNote('reply', 2, 'Agent')
  const r = noteRequest(store.state().p, n.id)
  assert.equal(r?.c?.id, p.clips[0].id)
  assert.equal(r?.now, 2)
  resolveNote(n.id, true)
  assert.equal(noteRequest(store.state().p, n.id), undefined)
  resolveNote(n.id, false)
  stop()
  postNote('later', 3)
  assert.deepEqual(ids, [n.id])
})
test('presence validates coordinates, leaves playhead untouched and clears on project switch', async () => {
  const { announce, useFeed } = await import('../src/activity.ts')
  const p = blank('presence')
  p.clips = [clip('video', 0, 6)]
  reset(p)
  assert.throws(() => announce({ summary: 'watch', time: 7 }))
  assert.throws(() => announce({ summary: 'watch', progress: 101 }))
  assert.throws(() => announce({ summary: 'watch', clipId: 'absent' }))
  announce({ summary: 'watch', time: 3, clipId: p.clips[0].id, progress: 45 })
  assert.equal(useFeed.getState().focus?.time, 3)
  assert.equal(store.clock.time, 0)
  reset(blank('next'))
  assert.equal(useFeed.getState().entries.length, 0)
})
test('new notes survive review of a pending draft without rebasing timeline edits', async () => {
  const { postNote, decide, revision } = await import('../src/review.ts')
  const p = blank('draft')
  const c = clip('video', 0, 6)
  p.clips = [c]
  reset(p)
  store.ui({ proposal: undefined })
  const result = await webmcp.transaction(
    'zoom',
    [
      {
        tool: 'add_zoom_keyframes',
        args: { clipId: c.id, keyframes: [{ time: 1, duration: 1, scale: 1.5, x: 0.5, y: 0.5 }] },
      },
    ],
    revision(p),
  )
  const n = postNote('second request', 3)
  decide(result.proposalId!, true)
  assert.equal(store.state().p.notes?.[0].id, n.id)
  assert.equal(store.state().p.clips[0].zoomKeys?.length, 1)
})

test('source notes resolve the exact overlapping clip for manual and continuous edits after cuts', async () => {
  const { postNote, resolveAnchor, notePosition } = await import('../src/review.ts')
  const { noteRequest } = await import('../src/collaboration.ts')
  const p = blank('anchors')
  const c = clip('video', 7, 4, { asset: 'v', offset: 2, speed: 2 })
  const other = clip('video', 7, 4, { asset: 'v', offset: 20 })
  p.clips = [other, c]
  reset(p, c.id)
  const n = postNote('zoom in', 8)
  assert.equal(n.source, 4)
  const current = store.state().p
  assert.equal(resolveAnchor(current, n)?.clip, c)
  assert.equal(notePosition(current, n), 8)
  assert.equal(notePosition(current, { ...n, source: 10 }), null)
  const cut = clip('video', 8, 2, { asset: 'v', offset: 4, speed: 2 })
  const updated = { ...current, clips: [other, cut] }
  assert.equal(resolveAnchor(updated, n)?.clip, cut)
  assert.equal(noteRequest(updated, n.id)?.c, cut)
  const reversed = { ...c, reverse: true }
  reset({ ...p, clips: [reversed] })
  const start = postNote('start', 7)
  assert.equal(start.source, 10)
  assert.equal(notePosition(store.state().p, start), 7)
  assert.equal(notePosition(store.state().p, { ...start, source: 2 }), null)
  assert.equal(notePosition(store.state().p, postNote('middle', 8)), 8)
})

test('manual checkpoints and comments persist across both undo and redo', async () => {
  const { postNote, checkpoint } = await import('../src/review.ts')
  const p = blank('undo')
  reset(p)
  store.edit({ bg: '#ffffff' })
  const v = checkpoint('After')
  store.undo()
  assert.equal(store.state().p.versions?.[0].id, v)
  const note = postNote('Keep', 0)
  const earlier = checkpoint('Before')
  store.undo(true)
  assert.deepEqual(
    store.state().p.versions?.map((x) => x.id),
    [earlier, v],
  )
  assert.equal(store.state().p.notes?.[0].id, note.id)
  assert.equal(store.state().p.bg, '#ffffff')
})

test('archives mark the new format, accept v1 and check all snapshots before writing', async () => {
  const { packProject, unpackProject } = await import('../src/engine/archive.ts')
  const { postNote, checkpoint, notePosition } = await import('../src/review.ts')
  const p = blank('v2')
  p.assets = [{ ...videoAsset('v', 6), url: 'data:video/mp4;base64,AQID' }]
  p.clips = [clip('video', 0, 4, { asset: 'v' }), clip('titles', 0, 4, { text: 'Title' })]
  reset(p)
  const note = postNote('removed', 1)
  checkpoint('current')
  const source = { ...store.state().p, notes: [{ ...note, asset: 'missing' }] }
  const file = await packProject(source)
  const size = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0)
  assert.equal(JSON.parse(await file.slice(4, 4 + size).text()).version, 2)
  const oldHeader = JSON.parse(await file.slice(4, 4 + size).text())
  oldHeader.version = 1
  const legacy = new Blob([file.slice(0, 4), JSON.stringify(oldHeader), file.slice(4 + size)])
  const loaded = await unpackProject(legacy, async () => {})
  assert.equal(loaded.notes![0].asset, 'missing')
  assert.equal(notePosition(loaded, loaded.notes![0]), null)
  assert.equal(notePosition(loaded, { ...loaded.notes![0], asset: undefined }), null)
  let writes = 0
  for (const invalid of [{ ratio: '3:5' }, { fps: 0 }, { fps: 241 }, { fps: '24' }]) {
    const v = source.versions![0]
    const malformed = { ...source, versions: [{ ...v, timeline: { ...v.timeline, ...invalid } }] } as Project
    await assert.rejects(
      unpackProject(await packProject(malformed), async () => {
        writes++
      }),
      /Invalid version/,
    )
  }
  assert.equal(writes, 0)
})

test('inspection describes a zoom against the post-ripple clip position', async () => {
  const { revision, decide } = await import('../src/review.ts')
  const p = blank('steps')
  const c = clip('video', 6, 4, { asset: 'v' })
  p.clips = [clip('video', 0, 6, { asset: 'v' }), c]
  p.assets = [videoAsset('v', 10)]
  reset(p)
  const r = await webmcp.transaction(
    'Move then zoom',
    [
      { tool: 'ripple_delete_range', args: { startSec: 1, endSec: 3 } },
      {
        tool: 'add_zoom_keyframes',
        args: { clipId: c.id, keyframes: [{ time: 1, scale: 2, x: 0.5, y: 0.5, duration: 1 }] },
      },
    ],
    revision(p),
  )
  assert.match(store.state().proposal!.steps[1], /at 5\.00s/)
  decide(r.proposalId!, false)
})

test('cancelling any analysis terminates its worker and prevents late drafts', async (t) => {
  const { revision } = await import('../src/review.ts')
  const previous = g.Worker
  t.after(() => {
    g.Worker = previous
  })
  const p = blank('abort')
  p.assets = [videoAsset('v', 10)]
  const c = clip('video', 0, 6, { asset: 'v' })
  p.clips = [c]
  reset(p)
  for (const [tool, mode] of [
    ['generate_captions', 'transcribe'],
    ['remove_pauses', 'silence'],
    ['enhance_audio', 'peak'],
  ]) {
    const controller = new AbortController()
    let terminated = 0,
      started = ''
    g.Worker = class {
      postMessage(data: { mode: string }) {
        started = data.mode
      }
      terminate() {
        terminated++
      }
    }
    const request = webmcp.transaction(tool, [{ tool, args: { clipId: c.id } }], revision(p), true, {
      signal: controller.signal,
    })
    assert.equal(started, mode)
    controller.abort()
    await assert.rejects(request, { name: 'AbortError' })
    assert.equal(terminated, 1)
    assert.equal(store.state().proposal, undefined)
    assert.equal(store.state().p, p)
  }
})
