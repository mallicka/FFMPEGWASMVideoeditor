export type MediaType = 'video' | 'audio' | 'image'
export type Asset = {
  id: string
  name: string
  type: MediaType
  duration: number
  width: number
  height: number
  size: number
  audio: boolean
  thumb?: string
  frames?: string[]
  wave?: number[]
  url?: string
  proxy?: boolean
  needsProxy?: boolean
}
export type Ratio = '16:9' | '9:16' | '1:1' | '4:5'
export type Track = {
  id: string
  name: string
  type: 'video' | 'audio' | 'text'
  muted?: boolean
  solo?: boolean
  hidden?: boolean
  locked?: boolean
  gain?: number
}
export const animated = ['x', 'y', 'scale', 'opacity', 'rotation', 'volume'] as const
export type Property = (typeof animated)[number]
type Key = { time: number; value: number }
export type Word = { text: string; start: number; end: number }
export const transitions = [
  'None',
  'Dissolve',
  'Dip to black',
  'Slide left',
  'Slide up',
  'Wipe',
  'Zoom',
] as const
export type Transition = (typeof transitions)[number]
export const looks = ['Original', 'Golden', 'Cinema', 'Cool', 'Noir', 'Fade', 'Punch', 'Sepia'] as const
export type Look = (typeof looks)[number]
export type Clip = Record<Property, number> & {
  id: string
  track: string
  asset?: string
  start: number
  duration: number
  offset: number
  speed: number
  reverse: boolean
  freeze?: number
  keys: Partial<Record<Property, Key[]>>
  ease: boolean
  flipX?: boolean
  flipY?: boolean
  crop: number[]
  fit: 'cover' | 'contain'
  brightness: number
  contrast: number
  saturation: number
  exposure: number
  look: Look
  chroma: number
  keyColor: string
  transition: Transition
  transitionTime: number
  fadeIn: number
  fadeOut: number
  muted?: boolean
  text?: string
  font: string
  size: number
  color: string
  pill: boolean
  shadow: boolean
  align: CanvasTextAlign
  outline?: boolean
  wordStyle?: boolean
  words?: Word[]
  caption?: boolean
  tracking?: number
}
export type Project = {
  removed?: string[]
  id: string
  name: string
  ratio: Ratio
  fps: number
  assets: Asset[]
  clips: Clip[]
  tracks: Track[]
  markers: number[]
  updated: number
  bg: string
}
export type Settings = { format: 'mp4' | 'webm' | 'wav'; quality: number; resolution: number; fps: number }
export const uid = () => crypto.randomUUID()
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
export const end = (c: Clip) => c.start + c.duration
export const lengthOf = (p: Project) => p.clips.reduce((a, c) => Math.max(a, end(c)), 0)
export function dimensions(ratio: Ratio, short = 1080) {
  const [w, h] = ratio.split(':').map(Number),
    f = short / Math.min(w, h)
  return [Math.round((w * f) / 2) * 2, Math.round((h * f) / 2) * 2]
}
export const timecode = (t: number, fps = 30, short = false) => {
  const f = Math.max(0, Math.round(t * fps)),
    s = Math.floor(f / fps)
  return (
    short ? [Math.floor(s / 60), s % 60] : [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f % fps]
  )
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
export function blank(name: string, ratio: Ratio = '16:9'): Project {
  return {
    name,
    id: uid(),
    ratio,
    fps: 30,
    updated: Date.now(),
    bg: '#000000',
    markers: [],
    assets: [],
    clips: [],
    tracks: [
      { id: 'titles', type: 'text', name: 'Text 1' },
      { id: 'video', type: 'video', name: 'Video 1' },
      { id: 'audio', type: 'audio', name: 'Audio 1' },
    ],
  }
}
export function clip(track: string, start: number, duration: number, options: Partial<Clip> = {}): Clip {
  return {
    id: uid(),
    track,
    start,
    duration,
    offset: 0,
    speed: 1,
    reverse: false,
    x: 0,
    y: 0,
    scale: 100,
    rotation: 0,
    opacity: 100,
    volume: 100,
    keys: {},
    ease: false,
    crop: [0, 0, 0, 0],
    fit: 'cover',
    brightness: 0,
    contrast: 0,
    saturation: 0,
    exposure: 0,
    look: 'Original',
    chroma: 0,
    keyColor: '#00ff00',
    transition: 'None',
    transitionTime: 0.65,
    fadeIn: 0,
    fadeOut: 0,
    font: 'Montserrat',
    size: 110,
    color: '#ffffff',
    pill: false,
    shadow: true,
    align: 'center',
    ...options,
  }
}
export function sourceAt(c: Clip, local: number) {
  return c.freeze ?? c.offset + (c.reverse ? c.duration - local : local) * c.speed
}
export function valueAt(c: Clip, k: Property, t: number) {
  const a = c.keys[k]
  if (!a?.length) return c[k]
  if (t <= a[0].time) return a[0].value
  for (let i = 1; i < a.length; i++) {
    const b = a[i],
      p = a[i - 1]
    if (t <= b.time) {
      const f = (t - p.time) / (b.time - p.time)
      return p.value + (b.value - p.value) * (c.ease ? f * f * (3 - 2 * f) : f)
    }
  }
  return a[a.length - 1].value
}
export function keyAt(c: Clip, k: Property, time: number, value?: number) {
  const a = (c.keys[k] || []).filter((x) => Math.abs(x.time - time) > 0.012)
  if (value !== undefined) a.push({ time, value })
  return { ...c.keys, [k]: a.sort((a, b) => a.time - b.time) }
}
export function animate(c: Clip, changes: Partial<Clip>, t: number) {
  let keys = c.keys
  for (const k of animated)
    if (changes[k] !== undefined && keys[k]?.length)
      keys = keyAt({ ...c, keys }, k, clamp(t - c.start, 0, c.duration), changes[k])
  return { ...changes, keys }
}
// Keep keyframes and transcript times relative to the visible range of each fragment.
export function slice(c: Clip, from: number, to: number): Clip {
  const duration = to - from,
    keys: Clip['keys'] = {}
  for (const k of animated) {
    const a = c.keys[k]
    if (!a?.length) continue
    const range = a
      .filter((x) => x.time > from && x.time < to)
      .map((x) => ({ time: x.time - from, value: x.value }))
    keys[k] = [
      { time: 0, value: valueAt(c, k, from) },
      ...range,
      { time: duration, value: valueAt(c, k, to) },
    ]
  }
  return {
    ...c,
    start: c.start + from,
    duration,
    keys,
    offset:
      c.freeze != null ? c.offset : Math.max(0, c.offset + (c.reverse ? c.duration - to : from) * c.speed),
    words: c.words
      ?.filter((w) => w.end > from && w.start < to)
      .map((w) => ({ ...w, start: Math.max(0, w.start - from), end: Math.min(duration, w.end - from) })),
    transition: from > 0 ? 'None' : c.transition,
    fadeIn: from > 0 ? 0 : c.fadeIn,
    fadeOut: to < c.duration ? 0 : c.fadeOut,
  }
}
export function ripple(p: Project, from: number, to: number): Project {
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id)),
    d = to - from
  if (d <= 0) return p
  return {
    ...p,
    markers: p.markers.filter((m) => m < from || m >= to).map((m) => (m < from ? m : m - d)),
    clips: p.clips.flatMap((c) => {
      if (locked.has(c.track) || end(c) <= from) return [c]
      if (c.start >= to) return [{ ...c, start: c.start - d }]
      const parts: Clip[] = []
      if (from - c.start >= 1 / p.fps - 1e-7) parts.push(slice(c, 0, from - c.start))
      if (end(c) - to >= 1 / p.fps - 1e-7)
        parts.push({ ...slice(c, to - c.start, c.duration), start: from, id: parts.length ? uid() : c.id })
      return parts
    }),
  }
}
export function retime(c: Clip, speed: number, reverse: boolean): Clip {
  const ratio = c.speed / speed,
    duration = c.duration * ratio,
    flip = reverse !== c.reverse
  const keys: Clip['keys'] = {}
  for (const k of animated) if (c.keys[k]) keys[k] = c.keys[k]!.map((a) => ({ ...a, time: a.time * ratio }))
  const words = c.words
    ?.map((w) => ({
      ...w,
      start: ratio * (flip ? c.duration - w.end : w.start),
      end: ratio * (flip ? c.duration - w.start : w.end),
    }))
    .sort((a, b) => a.start - b.start)
  return { ...c, keys, speed, reverse, words, duration, fadeIn: c.fadeIn * ratio, fadeOut: c.fadeOut * ratio }
}
export function audioOn(p: Project, c: Clip) {
  const track = p.tracks.find((t) => t.id === c.track)
  return (
    track && !c.muted && c.freeze == null && !track.muted && (!p.tracks.some((t) => t.solo) || track.solo)
  )
}
export function gain(c: Clip, t: number) {
  return (
    (valueAt(c, 'volume', t) / 100) *
    Math.max(0, Math.min(1, c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (c.duration - t) / c.fadeOut : 1))
  )
}
export function fitSize(c: Clip, a: Asset | undefined, w: number, h: number) {
  if (!a) return [w * 0.85, ((h * c.size) / 1080) * 1.25]
  const f = (c.fit === 'contain' ? Math.min : Math.max)(w / a.width, h / a.height)
  return [a.width * f, a.height * f]
}
export function firstFree(p: Project, track: string, start: number, duration: number, exclude?: string) {
  for (const c of p.clips
    .filter((x) => x.track === track && x.id !== exclude)
    .sort((a, b) => a.start - b.start)) {
    if (start + duration <= c.start + 0.00001) break
    if (start < end(c)) start = end(c)
  }
  return start
}
export function findPauses(rms: number[], step: number, threshold: number, minimum: number) {
  const ranges: number[][] = []
  let first = -1
  for (let i = 0; i <= rms.length; i++) {
    if (rms[i] < threshold) {
      if (first === -1) first = i
    } else if (first !== -1) {
      if ((i - first) * step >= minimum) ranges.push([first * step + 0.06, i * step - 0.06])
      first = -1
    }
  }
  return ranges
}

// Whisper can include padding tokens past the end of short samples. Bound their
// timestamps to the detected speech and reserve space for each remaining word.
export function speechWords(
  chunks: { text: string; timestamp: [number, number | null] }[],
  data: Float32Array,
): Word[] {
  const words = chunks.filter((c) => c.text.trim() && Number.isFinite(c.timestamp[0]))
  if (!words.length) return []
  let first = 0,
    last = data.length - 1
  while (first < last && Math.abs(data[first]) < 0.012) first++
  while (last > first && Math.abs(data[last]) < 0.012) last--
  if (first === last) return []
  const from = first / 16000,
    to = Math.min(data.length / 16000, last / 16000 + 0.05)
  const min = Math.min(0.08, (to - from) / words.length)
  const raw = words[0].timestamp[0]
  const final = words.at(-1)!.timestamp[0]
  const adjust = final > to && final > raw
  const scale = adjust ? (to - from - Math.min(0.3, (to - from) / words.length)) / (final - raw) : 1
  const shift = (t: number) => (adjust ? (t - raw) * scale + from : t)
  const result: Word[] = []
  for (const [i, c] of words.entries()) {
    const limit = to - (words.length - i - 1) * min
    const start = clamp(shift(c.timestamp[0]), result.at(-1)?.end ?? 0, limit - min)
    const next = words[i + 1]?.timestamp[0]
    const rawEnd = c.timestamp[1] ?? next ?? c.timestamp[0] + 0.5
    const end = clamp(shift(Math.min(rawEnd, next ?? Infinity, c.timestamp[0] + 1.35)), start + min, limit)
    result.push({ text: c.text.trim(), start, end })
  }
  return result
}
export function subtitles(p: Project) {
  const stamp = (s: number) => {
    const n = Math.round(s * 1000)
    return (
      [Math.floor(n / 3600000), Math.floor(n / 60000) % 60, Math.floor(n / 1000) % 60]
        .map((x) => String(x).padStart(2, '0'))
        .join(':') +
      ',' +
      String(n % 1000).padStart(3, '0')
    )
  }
  const titles = p.clips.filter((x) => x.text && x.caption).sort((a, b) => a.start - b.start)
  return titles
    .map((c, i) => [i + 1, stamp(c.start) + ' --> ' + stamp(end(c)), c.text, ''].join('\n'))
    .join('\n')
}
export function parseSubtitles(source: string, track: string, ratio: Ratio) {
  const seconds = (h: string, m: string, s: string, ms: string) =>
    (Number(h) || 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000
  return source
    .replace(/\r/g, '')
    .trim()
    .split(/\n\s*\n/)
    .flatMap((chunk) => {
      const lines = chunk.split('\n')
      const idx = lines.findIndex((l) => l.includes('-->'))
      const stamps = lines[idx]?.split('-->').map((stamp) => {
        const m = stamp.trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{1,3})/)
        return m ? seconds(m[1], m[2], m[3], m[4]) : NaN
      })
      const text = lines
        .slice(idx + 1)
        .join('\n')
        .replace(/<[^>]+>/g, '')
        .trim()
      if (!text || !stamps || !(stamps[1] > stamps[0])) return []
      return [
        clip(track, stamps[0], stamps[1] - stamps[0], {
          text,
          caption: true,
          y: 330,
          outline: true,
          size: ratio === '9:16' ? 54 : 80,
        }),
      ]
    })
}

export function keyTimes(c: Clip) {
  return [...new Set(animated.flatMap((k) => (c.keys[k] ?? []).map((key) => key.time)))].sort((a, b) => a - b)
}
