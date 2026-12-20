import { state, useStore } from './store'
import { notePosition } from './review'
import { end, type Project } from './model'

// Only consume new human notes while this particular project is armed.
export function watchNotes(enqueue: (id: string) => void) {
  const project = state().p.id
  const seen = new Set(state().p.notes?.map((n) => n.id))
  return useStore.subscribe(({ p }, before) => {
    if (p.id !== project || p.notes === before.p.notes) return
    for (const n of p.notes ?? []) {
      if (seen.has(n.id)) continue
      seen.add(n.id)
      if (!n.resolved && n.author === 'You') enqueue(n.id)
    }
  })
}
export function noteRequest(p: Project, id: string) {
  const n = p.notes?.find((n) => n.id === id && !n.resolved && n.author === 'You')
  if (!n) return
  const now = notePosition(p, n)
  if (now == null) return
  const clips = p.clips.filter((c) => c.asset && now >= c.start && now < end(c))
  const c =
    clips.find((c) => c.id === n.clipId) ??
    (n.asset
      ? clips.find((c) => c.asset === n.asset)
      : (clips.find((c) => p.tracks.find((t) => t.id === c.track)?.type === 'video') ?? clips[0]))
  return { p, c, now, label: n.text.slice(0, 600), note: id }
}
