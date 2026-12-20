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
  autoDuck?: boolean
  duckDb?: number
  collapsed?: boolean
}
export const animated = ['x', 'y', 'scale', 'opacity', 'rotation', 'volume'] as const
export type Property = (typeof animated)[number]
type Key = { time: number; value: number }
export type Word = {
  text: string
  start: number
  end: number
  sourceStart?: number
  sourceEnd?: number
}
export type CaptionPreset = 'static' | 'pill' | 'pop' | 'fill'
export type ZoomKey = {
  id: string
  time: number
  duration: number
  scale: number
  x: number
  y: number
  follow?: boolean
}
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
  captionPreset?: CaptionPreset
  highlightColor?: string
  autoCaption?: boolean
  edited?: boolean
  zoomKeys?: ZoomKey[]
}
export type ReviewNote = {
  id: string
  text: string
  time: number
  asset?: string
  source?: number
  clipId?: string
  author: 'You' | 'Agent'
  resolved: boolean
  created: number
}
export type Snapshot = {
  clips: Clip[]
  tracks: Track[]
  markers: number[]
  ratio: Ratio
  fps: number
  bg: string
}
export type Version = { id: string; label: string; created: number; timeline: Snapshot }
export type Project = {
  notes?: ReviewNote[]
  versions?: Version[]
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
      .map((w) => {
        const start = Math.max(0, Math.min(duration, w.start - from)),
          end = Math.max(0, Math.min(duration, w.end - from))
        const rawStart = w.sourceStart ?? sourceAt(c, w.start),
          rawEnd = w.sourceEnd ?? sourceAt(c, w.end)
        return {
          ...w,
          start,
          end,
          sourceStart: Math.min(rawStart, rawEnd),
          sourceEnd: Math.max(rawStart, rawEnd),
        }
      }),
    transition: from > 0 ? 'None' : c.transition,
    fadeIn: from > 0 ? 0 : c.fadeIn,
    fadeOut: to < c.duration ? 0 : c.fadeOut,
    zoomKeys: c.zoomKeys?.length
      ? c.zoomKeys
          .filter((k) => k.time + k.duration > from && k.time < to)
          .map((k) => {
            const start = Math.max(k.time, from),
              finish = Math.min(k.time + k.duration, to)
            return { ...k, time: start - from, duration: Math.max(0.001, finish - start) }
          })
      : c.zoomKeys,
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
  const zoomKeys = c.zoomKeys?.length
    ? c.zoomKeys
        .map((k) => ({
          ...k,
          time: Math.max(0, ratio * (flip ? c.duration - (k.time + k.duration) : k.time)),
          duration: k.duration * ratio,
        }))
        .sort((a, b) => a.time - b.time)
    : c.zoomKeys
  return {
    ...c,
    keys,
    speed,
    reverse,
    words,
    duration,
    zoomKeys,
    fadeIn: c.fadeIn * ratio,
    fadeOut: c.fadeOut * ratio,
  }
}
export function audioOn(p: Project, c: Clip) {
  const track = p.tracks.find((t) => t.id === c.track)
  if (!track || track.type === 'text') return false
  if (c.muted || c.freeze != null || track.muted) return false
  const soloed = p.tracks.some((t) => t.solo && t.type !== 'text')
  return !soloed || !!track.solo
}
export function trackVisible(p: Project, track: Track) {
  if (track.type === 'audio' || track.hidden) return false
  const soloed = p.tracks.some((t) => t.solo && t.type !== 'audio')
  return !soloed || !!track.solo
}
export function gain(c: Clip, t: number) {
  return (
    (valueAt(c, 'volume', t) / 100) *
    Math.max(0, Math.min(1, c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (c.duration - t) / c.fadeOut : 1))
  )
}
export function edgeRamp(c: Clip, t: number, ramp = 0.008) {
  const attack = c.fadeIn > 0 ? 1 : clamp(t / ramp, 0, 1)
  const release = c.fadeOut > 0 ? 1 : clamp((c.duration - t) / ramp, 0, 1)
  return Math.max(0, Math.min(attack, release))
}
export function clampFade(fadeIn: number, fadeOut: number, duration: number, changed: 'in' | 'out') {
  const d = Math.max(0, duration)
  let fi = clamp(fadeIn, 0, d),
    fo = clamp(fadeOut, 0, d)
  if (changed === 'in') fi = clamp(fi, 0, Math.max(0, d - fo))
  else fo = clamp(fo, 0, Math.max(0, d - fi))
  return { fadeIn: fi, fadeOut: fo }
}
export function duckGainAt(p: Project, track: Track, t: number) {
  if (!track.autoDuck) return 1
  const target = clamp(10 ** ((track.duckDb ?? -15) / 20), 0, 1)
  const intervals: [number, number][] = []
  for (const o of p.tracks) {
    if (o.id === track.id || o.autoDuck || o.type === 'text') continue
    for (const c of p.clips) {
      if (c.track !== o.id || !audioOn(p, c)) continue
      if (c.words?.length) {
        for (const w of c.words) {
          if (w.end <= w.start) continue
          intervals.push([Math.max(0, c.start + w.start - 0.12), c.start + w.end + 0.12])
        }
      } else {
        const a = p.assets.find((x) => x.id === c.asset)
        if (o.type === 'audio' || a?.audio) intervals.push([c.start, end(c)])
      }
    }
  }
  let mask = 0
  for (const [s, e] of intervals) {
    if (e <= s) continue
    if (t >= s && t <= e) mask = 1
    else if (t >= s - 0.08 && t < s) mask = Math.max(mask, (t - (s - 0.08)) / 0.08)
    else if (t > e && t <= e + 0.35) mask = Math.max(mask, 1 - (t - e) / 0.35)
  }
  if (mask <= 0) return 1
  return clamp(1 - (1 - target) * mask, Math.min(1, target), 1)
}
export function fitSize(c: Clip, a: Asset | undefined, w: number, h: number) {
  if (!a) return [w * 0.85, ((h * c.size) / 1080) * 1.25]
  const f = (c.fit === 'contain' ? Math.min : Math.max)(w / a.width, h / a.height)
  return [a.width * f, a.height * f]
}
export function canvasPointToZoomFocus(
  c: Clip,
  a: Asset | undefined,
  local: number,
  normX: number,
  normY: number,
  canvasW: number,
  canvasH: number,
): [number, number] {
  const v = (k: Property) => valueAt(c, k, local)
  const [cw, ch] = fitSize(c, a, canvasW, canvasH)
  const dx = normX * canvasW - (canvasW / 2 + (v('x') * canvasH) / 1080),
    dy = normY * canvasH - (canvasH / 2 + (v('y') * canvasH) / 1080)
  const angle = (v('rotation') * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  // Invert clip rotation, then scale and flip.
  const rx = dx * cos + dy * sin,
    ry = -dx * sin + dy * cos
  const scale = v('scale') / 100,
    sx = scale * (c.flipX ? -1 : 1),
    sy = scale * (c.flipY ? -1 : 1)
  let ix = sx ? rx / sx : rx,
    iy = sy ? ry / sy : ry
  // Invert the active zoom transform.
  const zoom = zoomTransformAt(c, local)
  if (zoom.scale > 1) {
    const fx = (zoom.focusX - 0.5) * cw,
      fy = (zoom.focusY - 0.5) * ch
    ix = ix / zoom.scale + fx
    iy = iy / zoom.scale + fy
  }
  return [clamp(ix / Math.max(1e-6, cw) + 0.5, 0, 1), clamp(iy / Math.max(1e-6, ch) + 0.5, 0, 1)]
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
export function findPauses(rms: number[], step: number, threshold: number, minimum: number, padding = 0.1) {
  const ranges: number[][] = []
  let first = -1
  for (let i = 0; i <= rms.length; i++) {
    if (rms[i] < threshold) {
      if (first === -1) first = i
    } else if (first !== -1) {
      if ((i - first) * step >= minimum) {
        const start = first * step + padding,
          end = i * step - padding
        if (start < end) ranges.push([start, end])
      }
      first = -1
    }
  }
  return ranges
}
export function resampleTo16kMono(channels: Float32Array[], sourceRate: number): Float32Array {
  if (!channels.length || !channels[0].length) return new Float32Array(0)
  const targetRate = 16000,
    frames = Math.max(...channels.map((c) => c.length)),
    outLength = Math.ceil((channels[0].length / sourceRate) * targetRate),
    out = new Float32Array(outLength)
  if (!frames || !(sourceRate > 0)) return out
  const ratio = sourceRate / targetRate,
    count = channels.length
  const read = (i: number) => {
    const idx = clamp(i, 0, frames - 1)
    let sum = 0
    for (const ch of channels) sum += ch[Math.min(idx, ch.length - 1)] ?? 0
    return sum / count
  }
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio
    if (ratio > 1) {
      const start = Math.max(0, pos - ratio / 2),
        finish = Math.min(frames, pos + ratio / 2)
      const first = Math.floor(start),
        last = Math.min(frames - 1, Math.ceil(finish) - 1)
      let sum = 0,
        weight = 0
      for (let j = first; j <= last; j++) {
        const overlap = Math.min(j + 1, finish) - Math.max(j, start)
        if (overlap <= 0) continue
        sum += read(j) * overlap
        weight += overlap
      }
      out[i] = weight ? sum / weight : read(Math.round(pos))
    } else {
      const base = Math.floor(pos),
        f = pos - base
      out[i] = read(base) * (1 - f) + read(base + 1) * f
    }
  }
  return out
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
const captionStyleKeys = [
  'font',
  'size',
  'color',
  'pill',
  'shadow',
  'outline',
  'align',
  'y',
  'tracking',
  'captionPreset',
  'highlightColor',
  'wordStyle',
] as const
function wordLocalSpan(c: Clip, w: Word): [number, number] {
  if (w.sourceStart != null && w.sourceEnd != null) {
    let a = (w.sourceStart - c.offset) / c.speed,
      b = (w.sourceEnd - c.offset) / c.speed
    if (c.reverse) {
      const nextA = c.duration - b,
        nextB = c.duration - a
      a = nextA
      b = nextB
    }
    return [clamp(a, 0, c.duration), clamp(b, 0, c.duration)]
  }
  return [clamp(w.start, 0, c.duration), clamp(w.end, 0, c.duration)]
}
// Rebuild clean caption cues from every surviving transcript clip on one explicit track.
export function projectCaptions(
  p: Project,
  options?: { adoptLegacy?: boolean },
): { tracks: Track[]; clips: Clip[] } {
  const existing = p.tracks.find((t) => t.name === 'Auto captions')
  if (existing?.locked) return { tracks: p.tracks, clips: p.clips }
  let track = existing
  const template = p.clips.find(
    (c) => c.caption && (c.autoCaption || (track != null && c.track === track.id)),
  )
  const style: Partial<Clip> = {}
  if (template) {
    for (const k of captionStyleKeys)
      if (template[k] !== undefined) (style as Record<string, unknown>)[k] = template[k]
  }
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  // Only remove generated clips that the user has not edited, and never touch locked tracks.
  const clips = p.clips.filter((c) => !(c.autoCaption && !c.edited && !locked.has(c.track)))
  const words: { text: string; start: number; end: number }[] = []
  for (const c of clips) {
    if (!c.words || c.caption) continue
    for (const w of c.words) {
      const [a, b] = wordLocalSpan(c, w)
      if (b <= a) continue
      words.push({ text: w.text, start: c.start + a, end: c.start + b })
    }
  }
  words.sort((a, b) => a.start - b.start)
  const cues: { text: string; start: number; end: number; words: Word[] }[] = []
  let group: { text: string; start: number; end: number }[] = []
  const flush = () => {
    if (!group.length) return
    const start = group[0].start,
      finish = Math.max(...group.map((w) => w.end))
    cues.push({
      text: group.map((w) => w.text).join(' '),
      start,
      end: finish,
      words: group.map((w) => ({ text: w.text, start: w.start - start, end: w.end - start })),
    })
    group = []
  }
  for (const w of words) {
    if (
      group.length &&
      (group.length >= 4 ||
        group.map((g) => g.text).join(' ').length + 1 + w.text.length > 19 ||
        w.start - group.at(-1)!.end > 0.4)
    )
      flush()
    group.push(w)
  }
  flush()
  cues.sort((a, b) => a.start - b.start)
  const resolved: { text: string; start: number; duration: number; words: Word[] }[] = []
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i],
      next = cues[i + 1]
    let finish = cue.end
    if (next && next.start < finish) finish = next.start
    const duration = finish - cue.start
    if (duration <= 0.0001) continue
    const ws = cue.words
      .map((w) => ({
        ...w,
        start: Math.max(0, Math.min(duration, w.start)),
        end: Math.max(0, Math.min(duration, w.end)),
      }))
      .filter((w) => w.end > w.start)
    if (!ws.length) continue
    resolved.push({ text: cue.text, start: cue.start, duration, words: ws })
  }
  // Never generate cues on top of user-edited caption cues on the auto caption track.
  const preserved = clips
    .filter((c) => track != null && c.track === track.id && c.edited)
    .map((c) => [c.start, end(c)] as const)
  const finalResolved = preserved.length
    ? resolved.filter((r) => !preserved.some(([s, e]) => r.start < e && r.start + r.duration > s))
    : resolved
  let finalClips = clips
  if (options?.adoptLegacy && finalResolved.length) {
    const ranges = finalResolved.map((r) => [r.start, r.start + r.duration] as const)
    finalClips = clips.filter((c) => {
      if (!(c.caption && c.wordStyle && !c.autoCaption && !c.edited && !locked.has(c.track))) return true
      return !ranges.some(([s, e]) => c.start < e && end(c) > s)
    })
  }
  if (!finalResolved.length && !track) return { tracks: p.tracks, clips: finalClips }
  if (!track) {
    const id = p.tracks.some((t) => t.id === 'auto-captions') ? uid() : 'auto-captions'
    track = { id, type: 'text', name: 'Auto captions' }
  }
  const tracks = p.tracks.includes(track) ? p.tracks : [track, ...p.tracks]
  const captionClips = finalResolved.map((r) =>
    clip(track!.id, r.start, r.duration, {
      text: r.text,
      size: style.size ?? (p.ratio === '9:16' ? 48 : 80),
      y: style.y ?? 330,
      outline: style.outline ?? true,
      caption: true,
      autoCaption: true,
      wordStyle: style.wordStyle ?? true,
      words: r.words,
      ...style,
    }),
  )
  return { tracks, clips: [...finalClips, ...captionClips] }
}
export function wordAnimState(preset: CaptionPreset, localTime: number, word: Word) {
  const length = Math.max(1e-6, word.end - word.start)
  const active = localTime >= word.start && localTime <= word.end
  const spoken = localTime >= word.end
  const progress = clamp((localTime - word.start) / length, 0, 1)
  let scale = 1,
    pillAlpha = 0
  if (preset === 'pop' && active) {
    const f = clamp(progress / 0.3, 0, 1)
    scale = 1 + 0.16 * (1 - (1 - f) * (1 - f))
  }
  if (preset === 'pill' && active) pillAlpha = 1
  return { active, spoken, progress, scale, pillAlpha }
}
const smooth = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}
export function zoomTransformAt(c: Clip, localTime: number) {
  const base = { scale: 1, focusX: 0.5, focusY: 0.5 }
  const keys = [...(c.zoomKeys ?? [])].sort((a, b) => a.time - b.time)
  if (!keys.length) return base
  const stateOf = (k: ZoomKey) => ({
    scale: Math.max(1, k.scale),
    focusX: k.x,
    focusY: k.y,
  })
  const clampFocus = (s: typeof base) => {
    const scale = Math.max(1, s.scale),
      half = scale <= 1 ? 0.5 : 0.5 / scale
    return {
      scale,
      focusX: clamp(s.focusX, half, 1 - half),
      focusY: clamp(s.focusY, half, 1 - half),
    }
  }
  const blend = (a: typeof base, b: typeof base, f: number) => {
    const e = smooth(f)
    return {
      scale: a.scale + (b.scale - a.scale) * e,
      focusX: a.focusX + (b.focusX - a.focusX) * e,
      focusY: a.focusY + (b.focusY - a.focusY) * e,
    }
  }
  const ramp = 0.28
  const rampInOf = (k: ZoomKey) => Math.min(ramp, Math.max(0.0001, k.duration || ramp))
  const evalKey = (i: number, t: number): typeof base => {
    const k = keys[i],
      target = stateOf(k),
      endT = k.time + Math.max(0, k.duration),
      rampIn = rampInOf(k)
    if (t < k.time + rampIn) return blend(renderedBefore(i, t), target, (t - k.time) / rampIn)
    if (t <= endT) return target
    const next = keys[i + 1]
    if (next && k.follow) {
      const gap = next.time - endT
      if (gap > 0 && t < next.time) return blend(target, stateOf(next), (t - endT) / gap)
    }
    const release = clamp((t - endT) / ramp, 0, 1)
    return release < 1 ? blend(target, base, release) : base
  }
  function renderedBefore(i: number, t: number): typeof base {
    if (i <= 0) return base
    const pk = keys[i - 1],
      pEnd = pk.time + Math.max(0, pk.duration),
      pTarget = stateOf(pk)
    if (t <= pEnd) return evalKey(i - 1, t)
    if (pk.follow) {
      const next = keys[i],
        gap = next.time - pEnd
      if (gap > 0 && t < next.time) return blend(pTarget, stateOf(next), (t - pEnd) / gap)
      return stateOf(next)
    }
    const release = clamp((t - pEnd) / ramp, 0, 1)
    return release < 1 ? blend(pTarget, base, release) : base
  }
  let idx = -1
  for (let i = 0; i < keys.length; i++) if (keys[i].time <= localTime) idx = i
  if (idx < 0) return clampFocus(base)
  return clampFocus(evalKey(idx, localTime))
}
export function applyCaptionStyleToAll(p: Project, source: Clip): Clip[] {
  const style = {
    font: source.font,
    size: source.size,
    color: source.color,
    pill: source.pill,
    shadow: source.shadow,
    outline: source.outline,
    align: source.align,
    tracking: source.tracking,
    y: source.y,
    captionPreset: source.captionPreset,
    highlightColor: source.highlightColor,
    wordStyle: source.wordStyle,
  }
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  return p.clips.map((c) => (c.caption && !locked.has(c.track) ? { ...c, ...style } : c))
}
export function minimapWindow(scrollLeft: number, viewportWidth: number, contentWidth: number) {
  const content = Math.max(1, contentWidth)
  const width = clamp(viewportWidth / content, 0, 1)
  const start = clamp(scrollLeft / content, 0, 1 - width)
  return { start, width }
}
export function minimapRangeToZoomScroll(
  startFrac: number,
  endFrac: number,
  viewportWidth: number,
  baseWidth: number,
) {
  const a = clamp(Math.min(startFrac, endFrac), 0, 1),
    b = clamp(Math.max(startFrac, endFrac), 0, 1),
    span = Math.max(0.0001, b - a),
    base = Math.max(1, baseWidth)
  const zoom = clamp(viewportWidth / (span * base), 0.25, 64)
  const content = base * zoom
  return { zoom, scrollLeft: Math.max(0, a * content) }
}
