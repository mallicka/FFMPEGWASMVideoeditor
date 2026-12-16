import type { Asset } from '../model'
export async function folder() {
  if (!navigator.storage?.getDirectory)
    throw Error('Local storage requires HTTPS or localhost in a compatible browser.')
  return (await navigator.storage.getDirectory()).getDirectoryHandle('cutroom', { create: true })
}
export async function handle(id: string, create = false) {
  return (await folder()).getFileHandle(id, { create })
}
export async function remove(id: string) {
  await (await folder()).removeEntry(id).catch(() => {})
}
export async function storeFile(id: string, file: Blob) {
  const out = await (await handle(id, true)).createWritable()
  await file.stream().pipeTo(out)
}
export async function readFile(a: Asset, proxy = false): Promise<Blob> {
  if (a.url) {
    const r = await fetch(a.url)
    if (!r.ok) throw Error('Missing ' + a.name)
    return r.blob()
  }
  return (await handle(a.id + (proxy && a.proxy ? '-proxy' : ''))).getFile()
}
