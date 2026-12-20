import { clock, state, edit, ui, selected, select } from './store'
import { end, lengthOf, sourceAt, uid, type Project, type ReviewNote, type Version } from './model'

const revisions = new WeakMap<Project, string>()
export function revision(p: Project) {
  if (!revisions.has(p)) revisions.set(p, uid())
  return revisions.get(p)!
}
export function requireRevision(id: unknown) {
  if (revision(state().p) !== id) throw Error('Timeline changed. Refresh get_review_state before editing.')
}
export function resolveAnchor(p: Project, n: ReviewNote) {
  if (n.source === undefined) {
    const active = p.clips.filter((c) => c.asset && n.time >= c.start && n.time < end(c))
    const clip =
      active.find((c) => c.id === n.clipId) ??
      (n.asset
        ? active.find((c) => c.asset === n.asset)
        : (active.find((c) => p.tracks.find((t) => t.id === c.track)?.type === 'video') ?? active[0]))
    return { time: n.time, clip }
  }
  if (!n.asset) return null
  const source = n.source
  for (const c of [...p.clips].sort((a, b) => Number(b.id === n.clipId) - Number(a.id === n.clipId))) {
    if (c.asset !== n.asset || c.freeze != null) continue
    // Exact endpoint comparison avoids rounding past the reverse start frame.
    const local = source === c.offset + c.duration * c.speed ? c.duration : (source - c.offset) / c.speed
    if (c.reverse ? local > 0 && local <= c.duration : local >= 0 && local < c.duration)
      return { time: c.start + (c.reverse ? c.duration - local : local), clip: c }
  }
  return null
}
export function notePosition(p: Project, n: ReviewNote) {
  return resolveAnchor(p, n)?.time ?? null
}
// A note changes the revision seen by remote callers, but never replaces an edit.
// Carry only note changes forward when the pending base is still current.
function updateNotes(p: Project, notes: Project['notes']) {
  const next = { ...p, notes, updated: Date.now() }
  const q = state().proposal
  ui({ p: next, ...(q?.base === p ? { proposal: { ...q, base: next, draft: { ...q.draft, notes } } } : {}) })
}
export function postNote(text: string, time = clock.time, author: ReviewNote['author'] = 'You') {
  const p = state().p
  if (!text.trim() || text.length > 1500 || !Number.isFinite(time) || time < 0 || time > lengthOf(p))
    throw Error('Check note text and time')
  const c = selected()
  const anchor =
    c?.asset && c.freeze == null && time >= c.start && time < end(c)
      ? { clipId: c.id, asset: c.asset, source: sourceAt(c, time - c.start) }
      : {}
  const note = { id: uid(), author, time, text: text.trim(), resolved: false, created: Date.now(), ...anchor }
  updateNotes(p, [...(p.notes ?? []), note])
  return note
}
export function resolveNote(id: string, resolved: boolean) {
  const p = state().p
  if (!p.notes?.some((n) => n.id === id)) throw Error('Unknown note')
  updateNotes(
    p,
    p.notes.map((n) => (n.id === id ? { ...n, resolved } : n)),
  )
}
function snapshot(p: Project, label: string): Version {
  const { clips, tracks, markers, ratio, fps, bg } = p
  return {
    id: uid(),
    created: Date.now(),
    label: label.slice(0, 150),
    timeline: { clips, tracks, markers, ratio, fps, bg },
  }
}
export function checkpoint(label: string) {
  const p = state().p
  const version = snapshot(p, label)
  ui({ p: { ...p, updated: Date.now(), versions: [version, ...(p.versions ?? []).slice(0, 19)] } })
  return version.id
}
export function commit(base: Project, draft: Project, label: string) {
  if (state().p !== base) throw Error('Timeline changed. Review the latest edits and try again.')
  const before = snapshot(base, 'Before ' + label)
  const { clips, tracks, markers, ratio, fps, bg, assets } = draft
  edit({
    clips,
    tracks,
    markers,
    ratio,
    fps,
    bg,
    assets,
    versions: [before, ...(base.versions ?? []).slice(0, 19)],
  })
  ui({ silencePreview: null })
  if (!selected()) select(clips[0])
  return before.id
}
export function restore(id: string) {
  const p = state().p,
    v = p.versions?.find((v) => v.id === id)
  if (!v) throw Error('Version unavailable')
  if (v.timeline.clips.some((c) => c.asset && !p.assets.some((a) => a.id === c.asset)))
    throw Error('A media file has been removed. Undo that removal first.')
  return commit(p, { ...p, ...v.timeline }, 'restoring ' + v.label)
}
export function decide(id: string, accept: boolean) {
  const q = state().proposal
  if (!q || q.id !== id) throw Error('Proposal unavailable')
  const rollbackId = accept ? commit(q.base, q.draft, q.label) : undefined
  ui({ proposal: undefined, lastDecision: { id, accepted: accept, rollbackId } })
  return rollbackId
}

// Describe the human's timeline changes without echoing transcripts or embedded media.
export function compareVersion(p: Project, id: string) {
  const old = p.versions?.find((v) => v.id === id)?.timeline
  if (!old) throw Error('Unknown checkpoint')
  function delta<T extends { id: string }>(from: T[], to: T[]) {
    const before = new Map(from.map((x) => [x.id, x]))
    const added: string[] = [],
      changed: { id: string; fields: string[] }[] = []
    for (const item of to) {
      const prev = before.get(item.id)
      if (!prev) {
        added.push(item.id)
        continue
      }
      before.delete(item.id)
      const fields = [...new Set([...Object.keys(prev), ...Object.keys(item)])].filter(
        (k) => JSON.stringify(prev[k as keyof T]) !== JSON.stringify(item[k as keyof T]),
      )
      if (fields.length) changed.push({ id: item.id, fields })
    }
    return { added, removed: [...before.keys()], changed }
  }
  return {
    clips: delta(old.clips, p.clips),
    tracks: delta(old.tracks, p.tracks),
    settings: (['ratio', 'fps', 'bg', 'markers'] as const).filter(
      (k) => JSON.stringify(old[k]) !== JSON.stringify(p[k]),
    ),
  }
}
