import { diffClips } from './diff'
import { create } from 'zustand'
import { state, useStore, clock } from './store'
import { lengthOf } from './model'

type Activity = { at: number; label: string; time?: number; progress?: number; clipId?: string }
type Feed = { entries: Activity[]; focus?: Activity }
export const useFeed = create<Feed>(() => ({ entries: [] }))
let expiry: ReturnType<typeof setTimeout>
export function clearFocus() {
  clearTimeout(expiry)
  useFeed.setState({ focus: undefined })
}
export function record(label: string, time?: number, clipId?: string, progress?: number) {
  const item = { at: Date.now(), label: label.slice(0, 300), time, clipId, progress }
  const focused = time !== undefined || clipId !== undefined
  useFeed.setState((old) => ({
    entries: [item, ...old.entries.slice(0, 79)],
    ...(focused ? { focus: item } : {}),
  }))
  if (focused) {
    clearTimeout(expiry)
    expiry = setTimeout(clearFocus, 20000)
    expiry.unref?.()
  }
}
export function announce(args: Record<string, unknown>) {
  const p = state().p
  const { summary, progress, time, clipId } = args
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 300)
    throw Error('Supply a short public activity summary')
  const c = p.clips.find((c) => c.id === clipId)
  if (clipId !== undefined && !c) throw Error('Clip unavailable')
  if (
    time !== undefined &&
    (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > lengthOf(p))
  )
    throw Error('Check timeline position')
  if (
    progress !== undefined &&
    (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100)
  )
    throw Error('Use a percentage between 0 and 100')
  record(summary, time ?? c?.start, c?.id, progress)
  return { ok: true }
}
useStore.subscribe((s, before) => {
  if (s.p.id !== before.p.id) {
    clearFocus()
    useFeed.setState({ entries: [] })
    return
  }
  if (s.proposal && s.proposal.id !== before.proposal?.id) {
    const q = s.proposal
    const first = diffClips(q.base, q.draft)[0]
    record('Proposed · ' + q.label, first?.segments[0].start ?? clock.time, first?.clip.id, 100)
  }
  if (s.lastDecision && s.lastDecision !== before.lastDecision) {
    clearFocus()
    record((s.lastDecision.accepted ? 'Applied · ' : 'Discarded · ') + (before.proposal?.label ?? 'Draft'))
  }
})
