import { uid, type Project } from '../model'
import { readFile, storeFile, remove } from './files'

// A small length-prefixed manifest and uncompressed originals. Blob slices keep
// large video files out of the JS heap.
export async function packProject(p: Project) {
  const files: Blob[] = []
  for (const a of p.assets) files.push(await readFile(a))
  const manifest = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      project: p,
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
    version !== 1 ||
    !Array.isArray(p?.assets) ||
    !Array.isArray(p.clips) ||
    !Array.isArray(p.tracks) ||
    !Array.isArray(p.markers) ||
    !['16:9', '9:16', '1:1', '4:5'].includes(p.ratio) ||
    typeof p.name !== 'string' ||
    !(p.fps > 0 && p.fps <= 240) ||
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
  for (const c of p.clips) {
    if (
      !Number.isFinite(c.start) ||
      !Number.isFinite(c.duration) ||
      c.duration <= 0 ||
      !p.tracks.some((t) => t.id === c.track) ||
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
