import { state, useStore } from './store'
import { resolveAnchor } from './review'
import { type Project } from './model'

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
  const anchor = resolveAnchor(p, n)
  if (!anchor) return
  return { p, c: anchor.clip, now: anchor.time, label: n.text.slice(0, 600), note: id }
}
