import { CanvasSink, AudioSampleSink, Conversion, Output, WebMOutputFormat, canEncodeVideo } from 'mediabunny'
import { storeFile, readFile, handle, remove } from '../engine/files'
import { fileTarget, openInput } from '../engine/containers'
import type { Asset } from '../model'
async function thumb(src: CanvasImageSource, width: number, height: number) {
  const c = new OffscreenCanvas(320, 180),
    ctx = c.getContext('2d')!
  const f = Math.max(320 / width, 180 / height)
  ctx.drawImage(src, (320 - width * f) / 2, (180 - height * f) / 2, width * f, height * f)
  const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.79 })
  return (
    'data:image/jpeg;base64,' +
    btoa(Array.from(new Uint8Array(await b.arrayBuffer()), (x) => String.fromCharCode(x)).join(''))
  )
}
async function inspect(file: File, id: string) {
  const a: Asset = {
    id,
    name: file.name,
    size: file.size,
    width: 0,
    height: 0,
    type: 'image',
    audio: false,
    duration: 5,
  }
  if (file.type.startsWith('image/') || /\.(jpg|jpeg|webp|png|avif|gif)$/i.test(file.name)) {
    const bmp = await createImageBitmap(file)
    a.width = bmp.width
    a.height = bmp.height
    a.thumb = await thumb(bmp, a.width, a.height)
    bmp.close()
    return a
  }
  const input = openInput(file)
  try {
    const [v, s] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])
    if (!v && !s) throw Error('No supported media tracks')
    a.duration = await input.computeDuration()
    if (!Number.isFinite(a.duration) || a.duration <= 0) throw Error('Cannot read duration')
    a.type = v ? 'video' : 'audio'
    if (v) {
      if (!(await v.canDecode()))
        throw Error('This browser cannot decode ' + (await v.getCodec()) + '. Try a VP9 WebM or H.264 MP4.')
      a.width = await v.getDisplayWidth()
      a.height = await v.getDisplayHeight()
      const stats = await v.computePacketStats(40)
      a.needsProxy =
        Math.max(a.width, a.height) >= 3600 ||
        stats.averageBitrate > 24e6 ||
        (stats.averagePacketRate > 50 && Math.max(a.width, a.height) >= 1920)
      const sink = new CanvasSink(v, { width: 320, height: 180, fit: 'cover', poolSize: 1 })
      const frames: string[] = []
      for await (const result of sink.canvasesAtTimestamps(
        [0.05, 0.26, 0.48, 0.7, 0.9].map((f) => a.duration * f),
      )) {
        if (result) frames.push(await thumb(result.canvas, 320, 180))
      }
      a.frames = frames
      a.thumb = frames[0]
    }
    if (s) {
      if (!(await s.canDecode())) throw Error('Unsupported audio codec ' + (await s.getCodec()))
      a.audio = true
      const wave = Array(Math.min(10000, Math.max(150, Math.round(a.duration * 65)))).fill(0)
      const sink = new AudioSampleSink(s)
      for await (const sample of sink.samples()) {
        try {
          const data = new Float32Array(sample.numberOfFrames)
          sample.copyTo(data, { format: 'f32-planar', planeIndex: 0 })
          for (let i = 0; i < data.length; i += 4) {
            const j = Math.floor(((sample.timestamp + i / sample.sampleRate) / a.duration) * wave.length)
            if (j >= 0 && j < wave.length) wave[j] = Math.max(wave[j], Math.abs(data[i]))
          }
        } finally {
          sample.close()
        }
      }
      a.wave = wave.map((x) => Math.round(x * 1000) / 1000)
    }
    return a
  } finally {
    input.dispose()
  }
}
async function proxy(asset: Asset) {
  const input = openInput(await readFile(asset))
  const id = asset.id + '-proxy'
  try {
    const output = new Output({
      format: new WebMOutputFormat(),
      target: await fileTarget(await handle(id, true)),
    })
    const conversion = await Conversion.init({
      input,
      output,
      audio: { discard: true },
      video: {
        ...(asset.width > asset.height ? { height: 540 } : { width: 540 }),
        frameRate: 30,
        codec: (await canEncodeVideo('vp9')) ? 'vp9' : 'vp8',
        bitrate: 1800000,
        keyFrameInterval: 0.5,
      },
    })
    if (!conversion.isValid) throw Error('Proxy encoding unavailable')
    await conversion.execute()
  } catch (e) {
    await remove(id)
    throw e
  } finally {
    input.dispose()
  }
}
self.onmessage = async ({ data: { id, file, asset, stored } }) => {
  try {
    if (asset) {
      await proxy(asset)
      self.postMessage({ id, done: true })
      return
    }
    if (!stored) await storeFile(id, file)
    self.postMessage({ id, result: await inspect(file, id) })
  } catch (e) {
    if (!asset) await remove(id)
    self.postMessage({ id, error: String(e) })
  }
}
