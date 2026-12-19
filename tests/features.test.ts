import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCaptionStyleToAll,
  audioOn,
  blank,
  clampFade,
  clip,
  duckGainAt,
  edgeRamp,
  end,
  findPauses,
  projectCaptions,
  resampleTo16kMono,
  slice,
  trackVisible,
  wordAnimState,
  zoomTransformAt,
  minimapWindow,
  minimapRangeToZoomScroll,
  type Project,
  type Track,
  type Word,
} from '../src/model.ts'

test('slice keeps word source coordinates while clamping local times', () => {
  const c = clip('video', 2, 4, {
    offset: 1,
    speed: 2,
    words: [
      { text: 'a', start: 0.5, end: 1.5 },
      { text: 'b', start: 2, end: 3 },
    ],
  })
  const cut = slice(c, 1, 3.5)
  assert.equal(cut.words?.length, 2)
  assert.deepEqual(cut.words?.[0], {
    text: 'a',
    start: 0,
    end: 0.5,
    sourceStart: 2,
    sourceEnd: 4,
  })
  assert.deepEqual(cut.words?.[1], {
    text: 'b',
    start: 1,
    end: 2,
    sourceStart: 5,
    sourceEnd: 7,
  })
  const again = slice(cut, 0.5, 1.5)
  assert.equal(again.words?.length, 1)
  assert.equal(again.words?.[0].text, 'b')
  assert.equal(again.words?.[0].start, 0.5)
  assert.equal(again.words?.[0].end, 1)
  assert.equal(again.words?.[0].sourceStart, 5)
  assert.equal(again.words?.[0].sourceEnd, 7)
})

test('findPauses uses configurable padding with a 100ms default and skips empty ranges', () => {
  const rms = [0.2, 0, 0.2, ...Array(6).fill(0), 0.2]
  const def = findPauses(rms, 0.1, 0.01, 0.5)
  assert.equal(def.length, 1)
  assert.ok(Math.abs(def[0][0] - 0.4) < 1e-6)
  assert.ok(Math.abs(def[0][1] - 0.8) < 1e-6)
  const narrow = findPauses(rms, 0.1, 0.01, 0.5, 0.06)
  assert.ok(Math.abs(narrow[0][0] - 0.36) < 1e-6)
  assert.ok(Math.abs(narrow[0][1] - 0.84) < 1e-6)
  assert.deepEqual(findPauses(rms, 0.1, 0.01, 0.5, 0.4), [])
})

test('edgeRamp gives an 8ms anti-click ramp only where fades are absent', () => {
  const c = clip('audio', 0, 2)
  assert.equal(edgeRamp(c, 0), 0)
  assert.ok(Math.abs(edgeRamp(c, 0.004) - 0.5) < 1e-9)
  assert.equal(edgeRamp(c, 0.008), 1)
  assert.equal(edgeRamp(c, 1), 1)
  assert.ok(Math.abs(edgeRamp(c, 1.996) - 0.5) < 1e-9)
  assert.equal(edgeRamp(c, 2), 0)
  assert.ok(Math.abs(edgeRamp(c, 0.05, 0.1) - 0.5) < 1e-9)
  const faded = clip('audio', 0, 2, { fadeIn: 1, fadeOut: 1 })
  assert.equal(edgeRamp(faded, 0), 1)
  assert.equal(edgeRamp(faded, 2), 1)
})

test('resampleTo16kMono returns exact length and mixes stereo to mono', () => {
  const frames = 48000
  const left = new Float32Array(frames).fill(0.8)
  const right = new Float32Array(frames).fill(0.2)
  const out = resampleTo16kMono([left, right], 48000)
  assert.equal(out.length, Math.ceil((frames / 48000) * 16000))
  assert.equal(out.length, 16000)
  for (const sample of out) assert.ok(Math.abs(sample - 0.5) < 0.02)
  assert.equal(resampleTo16kMono([new Float32Array(0)], 48000).length, 0)
  assert.equal(resampleTo16kMono([], 48000).length, 0)
})

test('resampleTo16kMono handles upsample and downsample lengths and signal energy', () => {
  const ups = resampleTo16kMono([new Float32Array(8000).fill(0.25)], 8000)
  assert.equal(ups.length, Math.ceil((8000 / 8000) * 16000))
  assert.equal(ups.length, 16000)
  assert.ok(Math.abs(ups[1234] - 0.25) < 1e-6)

  const sourceRate = 44100
  const frames = 22050
  const sine = new Float32Array(frames)
  for (let i = 0; i < frames; i++) sine[i] = Math.sin((2 * Math.PI * 440 * i) / sourceRate)
  const down = resampleTo16kMono([sine], sourceRate)
  assert.equal(down.length, Math.ceil((frames / sourceRate) * 16000))
  let energy = 0
  for (const x of down) energy += x * x
  assert.ok(Math.sqrt(energy / down.length) > 0.4)
})

test('projectCaptions rebuilds one clean auto caption track and preserves style', () => {
  const p = blank('Captions')
  const auto: Track = { id: 'auto', type: 'text', name: 'Auto captions' }
  p.tracks = [auto, ...p.tracks]
  p.clips = [
    clip('titles', 0, 3, {
      text: 'Old caption',
      caption: true,
      autoCaption: true,
      track: 'auto',
      font: 'Anton',
      size: 70,
      color: '#ff0000',
      captionPreset: 'fill',
      highlightColor: '#00ff00',
      y: 120,
      wordStyle: true,
      words: [{ text: 'Old', start: 0, end: 1 }],
    }),
    clip('video', 0, 4, {
      asset: 'v',
      words: [
        { text: 'one', start: 0.1, end: 0.4 },
        { text: 'two', start: 0.5, end: 0.8 },
        { text: 'three', start: 0.9, end: 1.2 },
        { text: 'four', start: 1.3, end: 1.6 },
        { text: 'five', start: 1.7, end: 2.0 },
      ],
    }),
    clip('titles', 0, 3, {
      text: 'Duplicate',
      caption: true,
      autoCaption: true,
      track: 'titles',
      words: [{ text: 'Duplicate', start: 0, end: 1 }],
    }),
  ]
  const out = projectCaptions(p)
  const tracks = out.tracks.filter((t) => t.name === 'Auto captions')
  assert.equal(tracks.length, 1)
  assert.equal(out.clips.some((c) => c.text === 'Old caption'), false)
  assert.equal(out.clips.some((c) => c.text === 'Duplicate'), false)
  const captions = out.clips.filter((c) => c.autoCaption)
  assert.equal(captions.length, 2)
  assert.equal(captions[0].text, 'one two three four')
  assert.equal(captions[1].text, 'five')
  assert.equal(captions[0].track, tracks[0].id)
  assert.equal(captions[0].font, 'Anton')
  assert.equal(captions[0].size, 70)
  assert.equal(captions[0].color, '#ff0000')
  assert.equal(captions[0].captionPreset, 'fill')
  assert.equal(captions[0].highlightColor, '#00ff00')
  assert.equal(captions[0].y, 120)
  for (const c of captions) {
    assert.equal(c.caption, true)
    assert.equal(c.words?.length !== undefined, true)
    for (const w of c.words ?? []) {
      assert.ok(w.start >= 0 && w.end <= c.duration + 1e-9)
    }
  }
  for (let i = 1; i < captions.length; i++)
    assert.ok(end(captions[i - 1]) <= captions[i].start + 1e-9, 'cues must not overlap')
})

test('projectCaptions splits by word count, characters and gaps', () => {
  const p = blank('Groups')
  p.clips = [
    clip('video', 0, 5, {
      words: [
        { text: 'hello', start: 0, end: 0.1 },
        { text: 'world', start: 0.11, end: 0.2 },
        { text: 'foo', start: 0.21, end: 0.3 },
        { text: 'barbaz', start: 0.31, end: 0.4 },
        { text: 'after', start: 1.2, end: 1.3 },
      ],
    }),
  ]
  const out = projectCaptions(p)
  assert.deepEqual(
    out.clips.filter((c) => c.autoCaption).map((c) => c.text),
    ['hello world foo', 'barbaz', 'after'],
  )
})

test('projectCaptions resolves overlapping cues and maps source times through offset and speed', () => {
  const p = blank('Overlap')
  p.clips = [
    clip('video', 5, 6, {
      offset: 2,
      speed: 2,
      words: [
        { text: 'w1', start: 0, end: 0.2, sourceStart: 6, sourceEnd: 8 },
        { text: 'w2', start: 0.1, end: 0.2, sourceStart: 8, sourceEnd: 9 },
        { text: 'w3', start: 0.2, end: 0.3, sourceStart: 9, sourceEnd: 10 },
        { text: 'w4', start: 0.3, end: 0.4, sourceStart: 10, sourceEnd: 13 },
        { text: 'w5', start: 0.5, end: 0.6, sourceStart: 11, sourceEnd: 12 },
      ],
    }),
  ]
  const out = projectCaptions(p)
  const cues = out.clips.filter((c) => c.autoCaption).sort((a, b) => a.start - b.start)
  assert.ok(cues.length >= 2)
  // First word has sourceStart 6 at offset 2 and speed 2 => local 2s, absolute 5 + 2 = 7s.
  assert.ok(Math.abs(cues[0].start - 7) < 1e-6)
  for (let i = 1; i < cues.length; i++)
    assert.ok(end(cues[i - 1]) <= cues[i].start + 1e-9, 'resolved cues must not overlap')
})

test('projectCaptions does not create an empty track when there are no words', () => {
  const p = blank('No words')
  p.clips = [clip('video', 0, 3)]
  const out = projectCaptions(p)
  assert.equal(out.tracks.some((t) => t.name === 'Auto captions'), false)
  assert.equal(out.clips.length, 1)
})

test('applyCaptionStyleToAll copies all style fields to caption clips only', () => {
  const p = blank('Styles')
  const source = clip('titles', 0, 2, {
    text: 'Source',
    font: 'Anton',
    size: 64,
    color: '#112233',
    pill: true,
    shadow: false,
    outline: true,
    align: 'left',
    tracking: 3,
    y: 200,
    captionPreset: 'pop',
    highlightColor: '#ff00ff',
    wordStyle: true,
  })
  const otherCaption = clip('titles', 2, 2, { text: 'Other', caption: true })
  const title = clip('titles', 4, 2, { text: 'Title' })
  p.clips = [source, otherCaption, title]
  const next = applyCaptionStyleToAll(p, source)
  assert.notEqual(next, p.clips)
  const changed = next[1]
  assert.equal(changed.font, 'Anton')
  assert.equal(changed.size, 64)
  assert.equal(changed.color, '#112233')
  assert.equal(changed.pill, true)
  assert.equal(changed.shadow, false)
  assert.equal(changed.outline, true)
  assert.equal(changed.align, 'left')
  assert.equal(changed.tracking, 3)
  assert.equal(changed.y, 200)
  assert.equal(changed.captionPreset, 'pop')
  assert.equal(changed.highlightColor, '#ff00ff')
  assert.equal(changed.wordStyle, true)
  assert.equal(next[2], p.clips[2])
})

test('wordAnimState reports active, spoken, progress, scale and pill alpha', () => {
  const word: Word = { text: 'hi', start: 1, end: 2 }
  const before = wordAnimState('pop', 0.5, word)
  assert.equal(before.active, false)
  assert.equal(before.spoken, false)
  assert.equal(before.progress, 0)
  assert.equal(before.scale, 1)
  assert.equal(before.pillAlpha, 0)

  const mid = wordAnimState('pop', 1.5, word)
  assert.equal(mid.active, true)
  assert.equal(mid.spoken, false)
  assert.ok(Math.abs(mid.progress - 0.5) < 1e-9)
  assert.ok(mid.scale > 1 && mid.scale <= 1.16)
  assert.equal(mid.pillAlpha, 0)

  const activeStart = wordAnimState('pop', 1, word)
  assert.ok(activeStart.scale >= 1 && activeStart.scale < 1.16)
  const activeEnd = wordAnimState('pop', 1.6, word)
  assert.ok(Math.abs(activeEnd.scale - 1.16) < 1e-9)

  const pill = wordAnimState('pill', 1.2, word)
  assert.equal(pill.pillAlpha, 1)
  assert.equal(pill.scale, 1)

  const after = wordAnimState('fill', 2.5, word)
  assert.equal(after.active, false)
  assert.equal(after.spoken, true)
  assert.equal(after.progress, 1)
  assert.equal(after.scale, 1)
  assert.equal(after.pillAlpha, 0)
})

test('zoomTransformAt eases in, holds, releases and clamps focus inside the frame', () => {
  const plain = clip('video', 0, 5)
  assert.deepEqual(zoomTransformAt(plain, 1), { scale: 1, focusX: 0.5, focusY: 0.5 })

  const zoomed = clip('video', 0, 5, {
    zoomKeys: [{ id: 'k', time: 1, duration: 2, scale: 2, x: 0.3, y: 0.7 }],
  })
  assert.deepEqual(zoomTransformAt(zoomed, 0.5), { scale: 1, focusX: 0.5, focusY: 0.5 })
  const entering = zoomTransformAt(zoomed, 1.14)
  assert.ok(Math.abs(entering.scale - 1.5) < 1e-6)
  assert.ok(Math.abs(entering.focusX - 0.4) < 1e-6)
  assert.ok(Math.abs(entering.focusY - 0.6) < 1e-6)
  const held = zoomTransformAt(zoomed, 2)
  assert.deepEqual(held, { scale: 2, focusX: 0.3, focusY: 0.7 })
  const releasing = zoomTransformAt(zoomed, 3.14)
  assert.ok(releasing.scale < 2 && releasing.scale > 1)
  assert.deepEqual(zoomTransformAt(zoomed, 4), { scale: 1, focusX: 0.5, focusY: 0.5 })

  const clamped = clip('video', 0, 4, {
    zoomKeys: [{ id: 'k', time: 0, duration: 2, scale: 2, x: 0, y: 1 }],
  })
  const value = zoomTransformAt(clamped, 1)
  assert.equal(value.scale, 2)
  assert.ok(value.focusX >= 0.25 - 1e-9 && value.focusX <= 0.75 + 1e-9)
  assert.ok(value.focusY >= 0.25 - 1e-9 && value.focusY <= 0.75 + 1e-9)
})

test('zoomTransformAt interpolates between consecutive keyframes when follow is enabled', () => {
  const c = clip('video', 0, 6, {
    zoomKeys: [
      { id: 'a', time: 0, duration: 1, scale: 2, x: 0.25, y: 0.25, follow: true },
      { id: 'b', time: 3, duration: 1, scale: 3, x: 0.6, y: 0.6 },
    ],
  })
  const mid = zoomTransformAt(c, 2)
  assert.ok(Math.abs(mid.scale - 2.5) < 1e-6)
  assert.ok(Math.abs(mid.focusX - 0.425) < 1e-6)
  assert.ok(Math.abs(mid.focusY - 0.425) < 1e-6)
  const second = zoomTransformAt(c, 3.5)
  assert.deepEqual(second, { scale: 3, focusX: 0.6, focusY: 0.6 })
})

test('clampFade keeps fadeIn + fadeOut within clip duration', () => {
  assert.deepEqual(clampFade(3, 2, 4, 'in'), { fadeIn: 2, fadeOut: 2 })
  assert.deepEqual(clampFade(3, 2, 4, 'out'), { fadeIn: 3, fadeOut: 1 })
  assert.deepEqual(clampFade(-2, -3, 4, 'in'), { fadeIn: 0, fadeOut: 0 })
  assert.deepEqual(clampFade(10, 10, 4, 'in'), { fadeIn: 0, fadeOut: 4 })
  const r = clampFade(1.5, 1.5, 3, 'out')
  assert.ok(r.fadeIn + r.fadeOut <= 3 + 1e-9)
})

test('audioOn scopes solo to audible track types and trackVisible handles solo and hidden', () => {
  const p = blank('Solo')
  p.tracks = [
    { id: 'text', type: 'text', name: 'Text 1', solo: true },
    { id: 'video', type: 'video', name: 'Video 1' },
    { id: 'audio', type: 'audio', name: 'Audio 1' },
    { id: 'audio2', type: 'audio', name: 'Audio 2' },
  ]
  const audioClip = clip('audio', 0, 2)
  const textClip = clip('text', 0, 2, { text: 'Hi' })
  assert.equal(audioOn(p, audioClip), true)
  assert.equal(audioOn(p, textClip), false)
  assert.equal(trackVisible(p, p.tracks[2]), false)

  p.tracks[2].solo = true
  assert.equal(audioOn(p, audioClip), true)
  assert.equal(audioOn(p, clip('audio2', 0, 2)), false)
  p.tracks[2].solo = false
  p.tracks[0].solo = false
  p.tracks[1].solo = true
  assert.equal(trackVisible(p, p.tracks[0]), false)
  assert.equal(trackVisible(p, p.tracks[1]), true)
  p.tracks[1].solo = false
  p.tracks[2].hidden = true
  assert.equal(trackVisible(p, p.tracks[2]), false)
  assert.equal(trackVisible(p, p.tracks[1]), true)
})

test('duckGainAt ducks under speech with attack and release ramps', () => {
  const p = blank('Duck')
  const musicTrack: Track = { id: 'music', type: 'audio', name: 'Music', autoDuck: true, duckDb: -15 }
  p.tracks = [
    { id: 'voice', type: 'video', name: 'Voice' },
    musicTrack,
  ]
  p.clips = [
    clip('voice', 0, 4, {
      asset: 'v',
      words: [
        { text: 'hello', start: 1, end: 2 },
      ],
    }),
    clip('music', 0, 4, { asset: 'm' }),
  ]
  const target = 10 ** (-15 / 20)
  assert.equal(duckGainAt(p, musicTrack, 0.5), 1)
  assert.equal(duckGainAt(p, p.tracks[0], 1.5), 1)
  assert.ok(Math.abs(duckGainAt(p, musicTrack, 1.5) - target) < 1e-9)
  // word padding starts the duck at 0.88 with an 80ms attack
  const attack = duckGainAt(p, musicTrack, 0.92)
  assert.ok(attack < 1 && attack > target)
  // release begins after 2.12 and lasts 350ms
  const release = duckGainAt(p, musicTrack, 2.22)
  assert.ok(release > target && release < 1)
  assert.equal(duckGainAt(p, musicTrack, 2.6), 1)

  // A non-ducked audio clip span also counts as voice activity.
  p.clips = [clip('voice', 0, 4, { asset: 'v' }), clip('music', 0, 4, { asset: 'm' })]
  p.assets = [
    { id: 'v', name: 'v', type: 'video', duration: 4, width: 1, height: 1, size: 1, audio: true },
    { id: 'm', name: 'm', type: 'audio', duration: 4, width: 0, height: 0, size: 1, audio: true },
  ]
  assert.ok(Math.abs(duckGainAt(p, musicTrack, 2) - target) < 1e-9)

  // A track never ducks under its own speech.
  p.tracks = [musicTrack]
  p.clips = [
    clip('music', 0, 4, {
      asset: 'm',
      words: [{ text: 'x', start: 0, end: 1 }],
    }),
  ]
  assert.equal(duckGainAt(p, musicTrack, 0.5), 1)
})

test('minimapWindow and minimapRangeToZoomScroll compute clamped view and zoom range', () => {
  assert.deepEqual(minimapWindow(100, 200, 1000), { start: 0.1, width: 0.2 })
  assert.deepEqual(minimapWindow(-50, 200, 1000), { start: 0, width: 0.2 })
  assert.deepEqual(minimapWindow(9999, 200, 1000), { start: 0.8, width: 0.2 })
  assert.deepEqual(minimapWindow(0, 2000, 1000), { start: 0, width: 1 })

  assert.deepEqual(minimapRangeToZoomScroll(0.25, 0.75, 500, 2000), {
    zoom: 0.5,
    scrollLeft: 250,
  })
  assert.deepEqual(minimapRangeToZoomScroll(0.25, 0.75, 1000, 2000), {
    zoom: 1,
    scrollLeft: 500,
  })
  const reversed = minimapRangeToZoomScroll(0.8, 0.2, 500, 2000)
  assert.ok(Math.abs(reversed.zoom - 500 / (0.6 * 2000)) < 1e-9)
  assert.ok(Math.abs(reversed.scrollLeft - 0.2 * 2000 * reversed.zoom) < 1e-9)
})
