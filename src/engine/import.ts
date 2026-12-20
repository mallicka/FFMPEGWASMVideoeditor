import { switchProject, edit, insert, newTrack, notify, selected, state, ui } from '../store'
import { dimensions, uid, type Asset } from '../model'
import { handle } from './files'
let jobs = 0
const pending = new Set<string>()
const mediaWorker = () =>
  new Worker(new URL('../workers/media.worker.ts', import.meta.url), { type: 'module' })
export function proxies() {
  const a = state().p.assets.find((a) => a.needsProxy && !a.proxy && !pending.has(a.id))
  if (!a || pending.size) return
  pending.add(a.id)
  const worker = mediaWorker()
  worker.onerror = (e) => {
    pending.delete(a.id)
    worker.terminate()
    notify(e.message || 'Proxy worker could not start')
  }
  worker.onmessage = ({ data }) => {
    worker.terminate()
    pending.delete(a.id)
    if (data.error) notify('Proxy failed. Playing original media.')
    const { p } = state()
    if (p.assets.some((x) => x.id === a.id)) {
      ui({
        p: {
          ...p,
          assets: p.assets.map((x) => (x.id === a.id ? { ...x, proxy: !!data.done, needsProxy: false } : x)),
        },
      })
    }
    proxies()
  }
  worker.postMessage({ id: a.id, asset: a })
}
export async function importFiles(
  files: File[],
  stored?: string,
  append = false,
  overlay?: number,
  galleryOnly = false,
) {
  const project = state().p.id
  if (!files.length) return
  if (files.some((f) => f.name.endsWith('.cutroom'))) {
    try {
      if (files.length !== 1) throw Error('Open one Cutroom project at a time')
      const { unpackProject } = await import('./archive')
      const restored = await unpackProject(files[0])
      if (state().p.id !== project) throw Error('Project changed during import')
      await switchProject(restored)
      proxies()
      return restored.assets
    } catch (e) {
      notify(String(e))
      return
    }
  }
  const imported: Asset[] = []
  jobs++
  const worker = mediaWorker()
  for (const file of files) {
    const id = stored ?? uid()
    ui({ busy: 'Importing ' + file.name })
    try {
      const a = await new Promise<Asset>((resolve, reject) => {
        worker.onmessage = ({ data }) => (data.error ? reject(data.error) : resolve(data.result))
        worker.onerror = (e) => reject(e.message)
        worker.postMessage({ file, id, stored })
      })
      if (state().p.id !== project) throw Error('Project changed during import')
      if (overlay !== undefined) {
        const { tracks, track } = newTrack('video')
        edit({ tracks })
        const [w, h] = dimensions(state().p.ratio)
        const portrait = w < h
        insert(
          a,
          { scale: portrait ? 22 : 28, x: Math.round((350 * w) / h), y: 337, fit: 'contain' },
          track.id,
          overlay,
        )
      } else if (append || (!galleryOnly && !state().p.clips.length)) insert(a)
      else edit({ assets: [...state().p.assets, a] })
      imported.push(a)
      proxies()
    } catch (e) {
      notify(file.name + ' · ' + String(e))
    }
  }
  worker.terminate()
  if (!--jobs) ui({ busy: '' })
  return imported
}
export async function capture(
  mode: 'Screen' | 'Camera' | 'Microphone',
  mic: boolean,
  onEnd: () => void,
  webcam = false,
) {
  const streams: MediaStream[] = []
  const cleanup = () => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
  try {
    const stream =
      mode === 'Screen'
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: !mic })
        : await navigator.mediaDevices.getUserMedia({
            video: mode === 'Camera',
            audio: mic || mode === 'Microphone',
          })
    streams.push(stream)
    let camera: MediaStream | undefined
    if (mode === 'Screen' && (mic || webcam)) {
      const devices = await navigator.mediaDevices.getUserMedia({ audio: mic, video: webcam })
      streams.push(devices)
      if (mic) stream.addTrack(devices.getAudioTracks()[0])
      if (webcam) camera = new MediaStream(devices.getVideoTracks())
    }
    const {
      MediaStreamVideoTrackSource,
      MediaStreamAudioTrackSource,
      Output,
      WebMOutputFormat,
      StreamTarget,
    } = await import('mediabunny')
    const fail = (e: unknown) => {
      notify(e)
      onEnd()
    }
    async function prepare(input: MediaStream, label: string) {
      const id = uid(),
        dest = await handle(id, true)
      const output = new Output({
        format: new WebMOutputFormat(),
        target: new StreamTarget(await dest.createWritable(), { chunked: true, chunkSize: 1 << 20 }),
      })
      const video = input.getVideoTracks()[0],
        audio = input.getAudioTracks()[0]
      if (video) {
        const source = new MediaStreamVideoTrackSource(video, { codec: 'vp9', bitrate: 6e6 })
        source.errorPromise.catch(fail)
        output.addVideoTrack(source)
      }
      if (audio) {
        const source = new MediaStreamAudioTrackSource(audio, { codec: 'opus', bitrate: 128000 })
        source.errorPromise.catch(fail)
        output.addAudioTrack(source)
      }
      ;(video ?? audio).onended = onEnd
      return {
        output,
        import: async (overlay?: number) => {
          const f = await dest.getFile()
          const file = new File([f], label + ' ' + new Date().toLocaleTimeString() + '.webm', {
            type: video ? 'video/webm' : 'audio/webm',
          })
          await importFiles([file], id, true, overlay)
        },
      }
    }
    const main = await prepare(stream, mode),
      inset = camera ? await prepare(camera, 'Camera') : null
    await Promise.all([main.output.start(), inset?.output.start()])
    return {
      stream: camera ?? stream,
      stop: async () => {
        try {
          await Promise.all([main.output.finalize(), inset?.output.finalize()])
        } finally {
          cleanup()
        }
        await main.import()
        if (inset) await inset.import(selected()?.start ?? 0)
      },
    }
  } catch (e) {
    cleanup()
    throw e
  }
}
