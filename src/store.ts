import { create } from 'zustand'
import { get, set, setMany, del, values } from 'idb-keyval'
import {
  blank,
  clamp,
  clip,
  end,
  firstFree,
  lengthOf,
  ripple,
  slice,
  sourceAt,
  uid,
  type Asset,
  type Clip,
  type Project,
  type Track,
} from './model'
import { demo } from './demo'
import { remove } from './engine/files'
export const panels = ['Media', 'Audio', 'Text', 'Captions', 'Transitions', 'Filters', 'Effects'] as const
export type Panel = (typeof panels)[number]
export type Modal = 'agent' | 'projects' | 'export' | 'shortcuts' | 'record' | 'convert' | null
type State = {
  review?: 'Activity' | 'Notes' | 'Assistant' | 'History'
  lastDecision?: { id: string; accepted: boolean; rollbackId?: string }
  draftCursor?: { id: string; time: number }
  proposal?: { id: string; label: string; base: Project; draft: Project; steps: string[] }
  p: Project
  selected?: string
  history: Project[]
  future: Project[]
  rate: number
  panel: Panel
  modal: Modal
  notice: string
  saved: boolean
  busy: string
  gpu?: boolean
  snap: boolean
  blade: boolean
  zoom: number
  showBox: boolean
  inspect: string
  fit: number
  volume: number
  convert?: Asset
  mobile: 'library' | 'preview' | 'inspector'
  ready: boolean
  silencePreview: {
    clipId: string
    rawRanges: [number, number][]
    ranges: [number, number][]
    paddingMs: number
    offset: number
    duration: number
    speed: number
    reverse: boolean
  } | null
  pickZoomFocus: boolean
  zoomFocus: [number, number]
}
const sample = demo()
export const useStore = create<State>(() => ({
  p: sample,
  selected: sample.clips[0].id,
  history: [],
  future: [],
  rate: 0,
  panel: 'Media',
  modal: null,
  notice: '',
  busy: '',
  saved: true,
  snap: true,
  blade: false,
  zoom: 1,
  showBox: false,
  inspect: 'Video',
  fit: 1,
  volume: 1,
  mobile: 'preview',
  ready: false,
  silencePreview: null,
  pickZoomFocus: false,
  zoomFocus: [0.5, 0.5],
}))
export const state = useStore.getState,
  ui = useStore.setState
export const selected = ({ p, selected }: State = state()) => p.clips.find((c) => c.id === selected)
export const previewMatches = (preview: State['silencePreview'], c?: Clip) =>
  !!preview &&
  !!c &&
  preview.clipId === c.id &&
  Math.abs(preview.offset - c.offset) < 1e-6 &&
  Math.abs(preview.duration - c.duration) < 1e-6 &&
  preview.speed === c.speed &&
  preview.reverse === c.reverse
export const trackOf = (c: Clip, p = state().p) => p.tracks.find((t) => t.id === c.track)
export const assetOf = (c?: Clip, p = state().p) => p.assets.find((a) => a.id === c?.asset)
export const clock = { time: 3.4, observers: new Set<() => void>() }
export function observe(fn: () => void) {
  clock.observers.add(fn)
  fn()
  return () => {
    clock.observers.delete(fn)
  }
}
export function tick(t: number) {
  clock.time = clamp(t, 0, lengthOf(state().p))
  clock.observers.forEach((fn) => fn())
}
let bookmark: number
function rememberPosition() {
  clearTimeout(bookmark)
  const id = state().p.id
  bookmark = window.setTimeout(() => {
    if (state().p.id === id) void set('time:' + id, clock.time).catch(() => {})
  }, 120)
}
export function seek(t: number) {
  ui({ rate: 0 })
  tick(t)
  rememberPosition()
}
export function play(rate = 1) {
  const len = lengthOf(state().p)
  if (!len) return
  if (rate > 0 && clock.time >= len) tick(0)
  if (rate < 0 && clock.time <= 0) tick(len)
  ui({ rate })
}
export function toggle() {
  state().rate ? ui({ rate: 0 }) : play()
}
export function modal(modal: Modal) {
  ui({ modal, rate: 0 })
}
let noticeTimer: number
export function notify(message: unknown) {
  ui({ notice: String(message) })
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => ui({ notice: '' }), 4500)
}
export function select(c?: Clip, showBox = false) {
  const a = assetOf(c)
  ui({
    selected: c?.id,
    showBox,
    inspect:
      c?.text != null
        ? 'Text'
        : a?.type === 'audio' || (c && trackOf(c)?.type === 'audio')
          ? 'Audio'
          : 'Video',
  })
}
let pending: number,
  saveVersion = 0
export async function save() {
  clearTimeout(pending)
  const { p } = state(),
    n = ++saveVersion
  try {
    await setMany([
      ['current', p.id],
      [p.id, p],
      ['time:' + p.id, clock.time],
    ])
    if (n === saveVersion && state().p === p) ui({ saved: true })
  } catch {
    notify('Project could not be saved. Check browser storage.')
  }
}
export const projects = async () =>
  (await values<Project>())
    .filter((p) => typeof p === 'object' && p?.clips)
    .sort((a, b) => b.updated - a.updated)
function open(p: Project, fresh = false, at?: number) {
  ui({
    p,
    ready: true,
    review: undefined,
    proposal: undefined,
    lastDecision: undefined,
    modal: null,
    history: [],
    future: [],
    selected: undefined,
    panel: 'Media',
    zoom: 1,
    rate: 0,
    blade: false,
    fit: 1,
    mobile: 'preview',
    silencePreview: null,
    pickZoomFocus: false,
    zoomFocus: [0.5, 0.5],
  })
  select(p.clips[0])
  tick(at ?? (fresh || p.assets[0]?.id === 'coast' ? 3.4 : 0))
  void save()
}
export async function init() {
  try {
    const id = await get<string>('current')
    const p = id && (await get<Project>(id))
    open(p || sample, !p, p ? await get<number>('time:' + p.id) : undefined)
  } catch {
    open(sample, true)
    notify('Storage unavailable. Edits may be lost on reload.')
  }
}
export async function switchProject(p: Project) {
  await save()
  const time = await get<number>('time:' + p.id).catch(() => undefined)
  open(p, false, time)
}
export async function deleteProject(p: Project) {
  const all = await projects()
  if (state().p.id === p.id) await switchProject(all.find((o) => o.id !== p.id) ?? blank('Untitled project'))
  await del(p.id)
  await del('time:' + p.id)
  for (const id of [...p.assets.filter((a) => !a.url).map((a) => a.id), ...(p.removed ?? [])])
    if (!all.some((o) => p.id !== o.id && o.assets.some((x) => x.id === id))) {
      await remove(id)
      await remove(id + '-proxy')
    }
}
// Keep removed files available for undo until the user explicitly reclaims space.
export async function reclaim() {
  const p = state().p
  if (!p.removed?.length) return
  const all = await projects()
  if (state().p !== p) return
  ui({ history: [], future: [], p: { ...p, removed: [] } })
  await save()
  for (const id of p.removed) {
    if (all.some((o) => o.assets.some((x) => x.id === id))) continue
    await remove(id)
    await remove(id + '-proxy')
  }
  notify('Unused local files cleared')
}
let group = '',
  last = 0
export function edit(changes: Partial<Project>, batch = '') {
  const { p, history } = state()
  const merge = batch && group === batch && performance.now() - last < 500
  group = batch
  last = performance.now()
  ui({
    p: { ...p, ...changes, updated: Date.now() },
    history: merge ? history : [...history.slice(-79), p],
    future: [],
  })
}
export function undo(redo = false) {
  const { p, history, future } = state()
  const next = (redo ? future : history).at(-1)
  if (!next) return
  group = ''
  ui({
    p:
      next.notes === p.notes && next.versions === p.versions
        ? next
        : { ...next, notes: p.notes, versions: p.versions },
    history: redo ? [...history, p] : history.slice(0, -1),
    future: redo ? future.slice(0, -1) : [...future, p],
    rate: 0,
    showBox: false,
  })
  if (!selected()) select(next.clips[0])
}
export function update(c: Clip, changes: Partial<Clip>, batch = '') {
  if (trackOf(c)?.locked) {
    notify('Unlock the track to edit')
    return
  }
  edit(
    { clips: state().p.clips.map((x) => (x.id === c.id ? { ...x, ...changes } : x)) },
    batch && c.id + batch,
  )
}
export function setTrack(track: Track, changes: Partial<Track>, batch = '') {
  edit({ tracks: state().p.tracks.map((t) => (t.id === track.id ? { ...t, ...changes } : t)) }, batch)
}
export function newTrack(type: Track['type'], p = state().p) {
  const names = new Set(p.tracks.map((t) => t.name))
  const prefix = { audio: 'Audio', text: 'Text', video: 'Video' }[type]
  let count = 1
  while (names.has(prefix + ' ' + count)) count++
  const track: Track = {
    id: uid(),
    name: prefix + ' ' + count,
    type,
  }
  const tracks = [...p.tracks]
  const i =
    type === 'text' ? 0 : type === 'audio' ? tracks.length : tracks.findIndex((t) => t.type !== 'text')
  tracks.splice(i < 0 ? tracks.length : i, 0, track)
  return { track, tracks }
}
export function insert(a?: Asset, options: Partial<Clip> = {}, dest?: string, time?: number) {
  const p = state().p,
    type = a ? (a.type === 'audio' ? 'audio' : 'video') : 'text'
  const tracks = p.tracks.filter((t) => t.type === type && !t.locked)
  const duration = options.duration ?? a?.duration ?? 4
  const base = tracks.find((t) => t.id === dest) ?? tracks.at(-1)
  let start =
    time ??
    (type === 'video' ? Math.max(0, ...p.clips.filter((c) => c.track === base?.id).map(end)) : clock.time)
  const available = tracks.find((t) => firstFree(p, t.id, start, duration) === start)
  let track = dest || (type === 'video' && time == null) ? base : available
  let rows = p.tracks
  if (!track) {
    const r = newTrack(type)
    track = r.track
    rows = r.tracks
  }
  start = firstFree(p, track.id, start, duration)
  const c = clip(track.id, start, duration, { asset: a?.id, ...options })
  edit({
    clips: [...p.clips, c],
    tracks: rows,
    assets: a && !p.assets.some((o) => o.id === a.id) ? [...p.assets, a] : p.assets,
  })
  select(c, !a)
  seek(start)
  ui({ mobile: 'preview' })
}
export function split(c = selected(), t = clock.time, freeze = false) {
  const p = state().p
  if (
    freeze &&
    c &&
    !trackOf(c)?.locked &&
    assetOf(c)?.type === 'video' &&
    Math.abs(t - c.start) < 1 / p.fps
  ) {
    const held = { ...c, id: uid(), duration: 2, freeze: sourceAt(c, 0), keys: {}, words: undefined }
    edit({
      clips: [
        ...p.clips.map((x) =>
          x.track === held.track && x.start >= held.start ? { ...x, start: x.start + 2 } : x,
        ),
        held,
      ],
    })
    select(held)
    seek(held.start)
    return
  }
  if (!c || t <= c.start || t >= end(c))
    c = p.clips.find((x) => !trackOf(x)?.locked && x.start < t && t < end(x) && trackOf(x)?.type === 'video')
  if (!c || trackOf(c)?.locked || Math.min(t - c.start, end(c) - t) < 1 / p.fps - 1e-7) {
    notify('Place the playhead inside an unlocked clip')
    return
  }
  const d = t - c.start,
    a = slice(c, 0, d),
    b = { ...slice(c, d, c.duration), id: uid() }
  const next = [a, b]
  if (freeze) {
    if (assetOf(c)?.type !== 'video') {
      notify('Select a video clip')
      return
    }
    next.splice(1, 0, { ...b, id: uid(), freeze: sourceAt(c, d), duration: 2, keys: {}, words: undefined })
    b.start += 2
  }
  edit({
    clips: p.clips.flatMap((x) =>
      x.id === c.id
        ? next
        : [freeze && x.track === c.track && x.start >= end(c) ? { ...x, start: x.start + 2 } : x],
    ),
  })
  select(next[1])
}
export function erase(close = false) {
  const c = selected(),
    p = state().p
  if (!c || trackOf(c)?.locked) return
  edit(close ? ripple(p, c.start, end(c)) : { clips: p.clips.filter((x) => x !== c) })
  select()
}
export function duplicate(c = selected()) {
  if (!c || trackOf(c)?.locked) return
  const { p } = state(),
    copy = { ...c, id: uid(), start: end(c) }
  edit({
    clips: [
      ...p.clips.map((x) =>
        x.track === c.track && x.start >= end(c) - 1e-6 ? { ...x, start: x.start + c.duration } : x,
      ),
      copy,
    ],
  })
  select(copy)
  seek(copy.start)
}
export function marker() {
  const { p } = state(),
    t = clock.time
  const a = p.markers.filter((m) => Math.abs(m - t) > 0.05)
  edit({ markers: a.length === p.markers.length ? [...a, t] : a })
}
useStore.subscribe((s, old) => {
  if (old.rate && !s.rate && s.p.id === old.p.id) rememberPosition()
  if (s.p === old.p || !s.ready) return
  if (s.p.id === old.p.id) {
    if (clock.time > lengthOf(s.p)) tick(lengthOf(s.p))
    ui({ saved: false })
    clearTimeout(pending)
    pending = window.setTimeout(save, 250)
  }
})
window.addEventListener('pagehide', () => {
  if (state().ready) void set('time:' + state().p.id, clock.time)
  if (!state().saved) void save()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !state().saved) void save()
})
export function detach(c: Clip) {
  const p = state().p
  if (trackOf(c)?.locked || !assetOf(c)?.audio || trackOf(c)?.type !== 'video' || c.freeze != null) return
  const available = p.tracks.find(
    (t) => t.type === 'audio' && !t.locked && firstFree(p, t.id, c.start, c.duration) === c.start,
  )
  const { track, tracks } = available ? { track: available, tracks: p.tracks } : newTrack('audio')
  const audio = {
    ...c,
    id: uid(),
    track: track.id,
    muted: false,
    keys: { volume: c.keys.volume ?? [] },
    transition: 'None' as const,
  }
  edit({ tracks, clips: [...p.clips.map((x) => (x === c ? { ...x, muted: true } : x)), audio] })
  select(audio)
}

let clipboard: { project: string; clip: Clip; type: Track['type'] } | undefined
export function copyClip(cut = false) {
  const c = selected()
  if (!c) return
  const track = trackOf(c)
  if (!track || (cut && track.locked)) return
  clipboard = { project: state().p.id, clip: c, type: track.type }
  if (cut) erase()
  else notify('Clip copied')
}
export function pasteClip() {
  const { p } = state()
  if (!clipboard || clipboard.project !== p.id) return
  const { clip: c, type } = clipboard
  if (c.asset && !assetOf(c)) {
    notify('The source file is no longer in this project')
    return
  }
  const start = clock.time
  const free = p.tracks.filter(
    (t) => t.type === type && !t.locked && firstFree(p, t.id, start, c.duration) === start,
  )
  const target = free.find((t) => t.id === c.track) ?? free[0]
  const { tracks, track } = target ? { tracks: p.tracks, track: target } : newTrack(type)
  const pasted = { ...c, id: uid(), start, track: track.id }
  edit({ tracks, clips: [...p.clips, pasted] })
  select(pasted)
  seek(start)
}
