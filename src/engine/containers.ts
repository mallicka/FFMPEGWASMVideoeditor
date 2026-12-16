import { Input, ALL_FORMATS, BlobSource, StreamTarget } from 'mediabunny'
export async function fileTarget(h: FileSystemFileHandle) {
  return new StreamTarget(await h.createWritable(), { chunked: true, chunkSize: 1 << 20 })
}
export const openInput = (file: Blob) => new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
