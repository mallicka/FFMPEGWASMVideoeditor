import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  animate,
  blank,
  clip,
  dimensions,
  end,
  findPauses,
  firstFree,
  gain,
  keyAt,
  lengthOf,
  retime,
  ripple,
  slice,
  sourceAt,
  speechWords,
  timecode,
  valueAt,
} from '../src/model.ts'

test('landscape and shorts output dimensions are even at all target sizes', () => {
  for (const short of [540, 720, 1080, 2160]) {
    const long = (short * 16) / 9
    assert.deepEqual(dimensions('16:9', short), [long, short])
    assert.deepEqual(dimensions('9:16', short), [short, long])
    assert.deepEqual(dimensions('1:1', short), [short, short])
    assert.ok(dimensions('4:5', short).every((x) => !(x % 2)))
  }
})
test('source time after reverse, speed changes, split and trim', () => {
  for (const reverse of [true, false])
    for (const speed of [0.5, 1, 2, 4]) {
      const c = clip('video', 1, 5, { offset: 3, reverse, speed })
      const cut = slice(c, 1.5, 4)
      assert.equal(sourceAt(c, 1.5), sourceAt(cut, 0))
      assert.equal(sourceAt(c, 4), sourceAt(cut, 2.5))
      const next = retime(c, 2, !reverse)
      assert.equal(sourceAt(next, 0), sourceAt(c, c.duration))
      assert.equal(sourceAt(next, next.duration), sourceAt(c, 0))
    }
})
test('ripple cuts all unlocked tracks and markers, preserving the source in point', () => {
  const p = blank('Ripple')
  p.tracks[0].locked = true
  p.clips = [clip('video', 0, 8), clip('audio', 4, 5), clip('titles', 0, 8), clip('video', 8, 1)]
  p.markers = [1, 4, 7]
  const out = ripple(p, 3, 5)
  assert.deepEqual(out.markers, [1, 5])
  assert.deepEqual(
    out.clips.map((x) => [x.track, x.start, end(x), x.offset]),
    [
      ['video', 0, 3, 0],
      ['video', 3, 6, 5],
      ['audio', 3, 7, 1],
      ['titles', 0, 8, 0],
      ['video', 6, 7, 0],
    ],
  )
  assert.equal(lengthOf(out), 8)
  assert.equal(new Set(out.clips.map((c) => c.id)).size, out.clips.length)
  assert.equal(lengthOf(p), 9)
})
test('linear and eased keyframes stay anchored on cuts', () => {
  const c = clip('video', 4, 5)
  c.keys = keyAt(c, 'scale', 0, 100)
  c.keys = keyAt(c, 'scale', 5, 200)
  assert.equal(valueAt(c, 'scale', 1.25), 125)
  assert.equal(valueAt({ ...c, ease: true }, 'scale', 1.25), 115.625)
  const after = slice(c, 2, 4)
  assert.equal(valueAt(after, 'scale', 0), 140)
  assert.equal(valueAt(after, 'scale', 2), 180)
  assert.equal(animate(c, { scale: 160 }, 5).keys?.scale?.[1].time, 1)
})
test('keyframe gain and fades scale audio', () => {
  const c = clip('audio', 0, 4, { volume: 50, fadeIn: 1, fadeOut: 2 })
  assert.equal(gain(c, 0), 0)
  assert.equal(gain(c, 0.5), 0.25)
  assert.equal(gain(c, 2), 0.5)
  assert.equal(gain(c, 3.5), 0.125)
  assert.equal(gain(c, 4), 0)
})
test('a freeze frame holds independent of local time', () => {
  const c = clip('video', 0, 4, { freeze: 7.14 })
  assert.equal(sourceAt(c, 0), sourceAt(c, 3))
  assert.equal(sourceAt(slice(c, 0.5, 2), 1), 7.14)
})
test('silence ignores short gaps and preserves speech margins', () => {
  const a = [0.2, 0, 0.2, ...Array(6).fill(0), 0.2]
  const r = findPauses(a, 0.1, 0.01, 0.5, 0.06)
  assert.equal(r.length, 1)
  assert.ok(Math.abs(r[0][0] - 0.36) < 1e-6)
  assert.ok(Math.abs(r[0][1] - 0.84) < 1e-6)
})
test('word timestamps stay within clip and consecutive words do not overlap', () => {
  const words = speechWords(
    [
      { text: 'Hello', timestamp: [0.3, 0.9] },
      { text: 'world', timestamp: [1.2, 12] },
    ],
    new Float32Array(16000).fill(0.5),
  )
  assert.equal(words.length, 2)
  assert.ok(words[0].start >= 0 && words[0].end <= words[1].start)
  assert.ok(words[1].end <= 1 && words[1].start < words[1].end)
})
test('empty gaps, adjacent edges and collisions determine available drop positions', () => {
  const p = blank('Gaps')
  p.clips = [clip('video', 1, 3), clip('video', 5, 1)]
  assert.equal(firstFree(p, 'video', 0, 1), 0)
  assert.equal(firstFree(p, 'video', 1, 1), 4)
  assert.equal(firstFree(p, 'video', 1, 2), 6)
  assert.equal(firstFree(p, 'audio', 1, 3), 1)
})
test('frame counter handles rollovers', () => {
  assert.equal(timecode(59.999, 30), '00:01:00:00')
  assert.equal(timecode(3601.5, 60), '01:00:01:30')
})

import { parseSubtitles, subtitles } from '../src/model.ts'
test('SRT cues round-trip multiline text with millisecond precision', () => {
  const p = blank('Subtitles')
  const source = '1\n00:00:01,560 --> 00:00:02,999\nFirst\nline\n\n2\n00:01:01,200 --> 00:01:03,750\nNext\n'
  p.clips = parseSubtitles(source, 'titles', p.ratio)
  assert.equal(p.clips.length, 2)
  assert.equal(subtitles(p), source)
})
import { keyTimes } from '../src/model.ts'
test('reset transforms and detached audio tolerate absent channel keyframes', () => {
  const c = clip('video', 0, 3, { keys: { volume: undefined, opacity: undefined } })
  assert.deepEqual(keyTimes(c), [])
  c.keys = keyAt(c, 'x', 2, 100)
  c.keys = keyAt(c, 'y', 2, 110)
  c.keys = keyAt(c, 'x', 0, 0)
  assert.deepEqual(keyTimes(c), [0, 2])
})
