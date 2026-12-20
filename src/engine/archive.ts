import { uid, type Project } from '../model'
import { readFile, storeFile, remove } from './files'

// A small length-prefixed manifest and uncompressed originals. Blob slices keep
// large video files out of the JS heap.
export async function packProject(p: Project) {
  const files: Blob[] = []
  for (const a of p.assets) files.push(await readFile(a))
  const manifest = new TextEncoder().encode(
    JSON.stringify({
      // Version 1 readers only remap active clips, losing history and note links.
      version: 2,
      project: {
        ...p,
        versions: p.versions?.filter((v) =>
          v.timeline.clips.every((c) => !c.asset || p.assets.some((a) => a.id === c.asset)),
        ),
      },
      sizes: files.map((f) => f.size),
      types: files.map((f) => f.type),
    }),
  )
  if (manifest.length > 64 * 1024 * 1024) throw Error('Project metadata exceeds 64 MiB')
  const header = new DataView(new ArrayBuffer(4))
  header.setUint32(0, manifest.length)
  return new Blob([header.buffer, manifest, ...files], { type: 'application/octet-stream' })
}

export async function unpackProject(file: Blob, write = storeFile) {
  const size = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0)
  if (size > 64 * 1024 * 1024) throw Error('Invalid manifest length')
  let pos = 4 + size
  const {
    version,
    project: p,
    sizes,
    types,
  } = JSON.parse(await file.slice(4, pos).text()) as {
    version: number
    project: Project
    sizes: number[]
    types: string[]
  }
  if (
    (version !== 1 && version !== 2) ||
    !Array.isArray(p?.assets) ||
    !Array.isArray(p.clips) ||
    !Array.isArray(p.tracks) ||
    !Array.isArray(p.markers) ||
    typeof p.name !== 'string' ||
    !Array.isArray(sizes) ||
    !Array.isArray(types) ||
    sizes.length !== p.assets.length ||
    types.length !== sizes.length ||
    sizes.some((n) => !Number.isSafeInteger(n) || n < 0) ||
    sizes.reduce((a, b) => a + b, pos) !== file.size
  )
    throw Error('Invalid or incomplete Cutroom project')
  const ids = new Map(p.assets.map((a) => [a.id, uid()]))
  if (ids.size !== p.assets.length) throw Error('Duplicate asset')
  if (
    p.notes !== undefined &&
    (!Array.isArray(p.notes) || p.notes.some((n) => typeof n.text !== 'string' || !Number.isFinite(n.time)))
  )
    throw Error('Invalid notes')
  if (p.versions !== undefined && (!Array.isArray(p.versions) || p.versions.length > 20))
    throw Error('Invalid version history')
  for (const n of p.notes ?? []) if (n.asset) n.asset = ids.get(n.asset) ?? n.asset
  for (const timeline of [p, ...(p.versions ?? []).map((v) => v.timeline)]) {
    if (
      !timeline ||
      !['16:9', '9:16', '1:1', '4:5'].includes(timeline.ratio) ||
      !Number.isFinite(timeline.fps) ||
      timeline.fps <= 0 ||
      timeline.fps > 240 ||
      !Array.isArray(timeline.clips) ||
      !Array.isArray(timeline.tracks) ||
      !Array.isArray(timeline.markers)
    )
      throw Error('Invalid version')
    for (const c of timeline.clips) {
      if (
        !Number.isFinite(c.start) ||
        !Number.isFinite(c.duration) ||
        c.duration <= 0 ||
        !timeline.tracks.some((t) => t.id === c.track) ||
        !c.keys ||
        !Array.isArray(c.crop)
      )
        throw Error('Invalid timeline')
      if (c.asset !== undefined) {
        const id = ids.get(c.asset)
        if (!id) throw Error('Missing media')
        c.asset = id
      }
    }
  }
  p.id = uid()
  delete p.removed
  for (const a of p.assets) {
    a.id = ids.get(a.id)!
    delete a.url
    if (a.proxy) a.needsProxy = true
    delete a.proxy
    if (a.thumb && !a.thumb.startsWith('data:image/')) delete a.thumb
    a.frames = a.frames?.filter((s) => s.startsWith('data:image/'))
  }
  const written: string[] = []
  try {
    for (const [i, a] of p.assets.entries()) {
      written.push(a.id)
      await write(a.id, file.slice(pos, pos + sizes[i], types[i]))
      pos += sizes[i]
    }
  } catch (e) {
    await Promise.allSettled(written.map(remove))
    throw e
  }
  return p
}
