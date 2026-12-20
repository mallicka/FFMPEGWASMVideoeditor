import type { Project, Clip } from './model'

function display(value: unknown): string {
  if (value == null) return 'none'
  if (typeof value === 'number') return String(+value.toFixed(4))
  if (typeof value === 'string') return value || 'empty'
  if (Array.isArray(value)) return value.map(display).join(', ') || 'none'
  if (typeof value === 'object')
    return (
      Object.entries(value)
        .filter(([k]) => k !== 'id')
        .map(([k, v]) => k + ' ' + display(v))
        .join(' · ') || 'none'
    )
  return String(value)
}
export function diffClips(base: Project, draft: Project) {
  const before = new Map(base.clips.map((c) => [c.id, c]))
  const after = new Map(draft.clips.map((c) => [c.id, c]))
  const changes = []
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id),
      b = after.get(id)
    if (a === b) continue
    const clip = (b ?? a)!
    const fields = (Object.keys({ ...a, ...b }) as (keyof Clip)[]).filter(
      (k) => k !== 'id' && JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]),
    )
    if (!fields.length) continue
    const kind = !a ? 'added' : !b ? 'removed' : 'changed'
    const label =
      (clip.caption ? 'Caption · ' : clip.text ? 'Title · ' : '') +
      (clip.text || (b ? draft : base).assets.find((x) => x.id === clip.asset)?.name || 'Clip')
    const details = fields
      .filter(
        (k) =>
          (a && b) ||
          [
            'start',
            'duration',
            'text',
            'captionPreset',
            'zoomKeys',
            'transition',
            'look',
            'volume',
            'keys',
          ].includes(k),
      )
      .map((k) => {
        const name = k.replace(/([A-Z])/g, ' $1').toLowerCase()
        return name + ' ' + (a && b ? display(a[k]) + ' → ' + display(b[k]) : display(clip[k]))
      })
    const zoomOnly = fields.length === 1 && fields[0] === 'zoomKeys'
    const zooms = zoomOnly
      ? [...(a?.zoomKeys ?? []), ...(b?.zoomKeys ?? [])].filter(
          (k) => !(a?.zoomKeys?.includes(k) && b?.zoomKeys?.includes(k)),
        )
      : []
    const segments = zooms.length
      ? zooms.map((k) => ({ start: clip.start + k.time, duration: k.duration, title: k.scale + '× zoom' }))
      : [{ start: clip.start, duration: clip.duration, title: '' }]
    changes.push({ clip, kind, label, details, fields, segments })
  }
  return changes.sort((a, b) => a.segments[0].start - b.segments[0].start)
}
