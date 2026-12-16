import {
  AudioSample,
  AudioSampleSource,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  WavOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny'
import { audioOn, dimensions, lengthOf, type Project, type Settings } from '../model'
import { renderer } from '../engine/render'
import { handle, remove } from '../engine/files'
import { fileTarget } from '../engine/containers'
import { mix, rate } from '../engine/audio'
type Job = { p: Project; s: Settings; dest?: FileSystemFileHandle; temp: string }
self.onmessage = async ({ data: { p, s, dest, temp } }: MessageEvent<Job>) => {
  try {
    const len = lengthOf(p),
      frames = Math.ceil(len * s.fps - 0.000001)
    const [width, height] = dimensions(p.ratio, s.resolution)
    const wav = s.format === 'wav',
      mp4 = s.format === 'mp4'
    const audio = p.clips.some((c) => audioOn(p, c) && p.assets.find((a) => a.id === c.asset)?.audio)
    if (wav && !audio) throw Error('Add or unmute an audio clip first.')
    const codec = mp4 ? 'avc' : 'vp9'
    const bitrate = Math.round(width * height * s.fps * 0.14 * s.quality)
    if (!wav && !(await canEncodeVideo(codec, { width, height, bitrate })))
      throw Error(
        'Video encoder unavailable at this size. Try ' + (mp4 ? 'WebM' : 'MP4') + ' or a lower resolution.',
      )
    const audioCodec = wav ? 'pcm-s16' : mp4 ? 'aac' : 'opus'
    if (
      audio &&
      !wav &&
      !(await canEncodeAudio(audioCodec, { sampleRate: rate, numberOfChannels: 2, bitrate: 160000 }))
    ) {
      if (mp4) {
        const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
        registerAacEncoder()
      } else throw Error('Opus audio encoding unavailable. Try MP4.')
    }
    const target = await fileTarget(dest ?? (await handle(temp, true)))
    const output = new Output({
      format: wav
        ? new WavOutputFormat()
        : mp4
          ? new Mp4OutputFormat({ fastStart: false })
          : new WebMOutputFormat(),
      target,
    })
    const canvas = new OffscreenCanvas(width, height)
    const engine = wav ? null : await renderer(canvas)
    const video = wav ? null : new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 })
    if (video) output.addVideoTrack(video, { frameRate: s.fps })
    const sound = audio ? new AudioSampleSource({ codec: audioCodec, bitrate: 160000 }) : null
    if (sound) output.addAudioTrack(sound)
    await output.start()
    try {
      for (let i = 0; i < frames; i++) {
        const t = i / s.fps
        if (video && engine) {
          await engine.draw(p, t)
          await video.add(t, 1 / s.fps)
        }
        if (sound && i % 15 === 0) {
          const n = Math.min(Math.round((len - t) * rate), (15 * rate) / s.fps)
          if (n > 0) {
            const data = await mix(p, t, n)
            const sample = new AudioSample({
              data,
              timestamp: t,
              format: 'f32',
              sampleRate: rate,
              numberOfChannels: 2,
            })
            try {
              await sound.add(sample)
            } finally {
              sample.close()
            }
          }
        }
        if (i % 4 === 0) self.postMessage({ progress: (i + 1) / frames })
      }
      await output.finalize()
      self.postMessage({ done: true, file: dest ? undefined : await (await handle(temp)).getFile() })
    } catch (e) {
      if (output.state === 'started') await output.cancel()
      throw e
    }
  } catch (e) {
    if (!dest) await remove(temp)
    self.postMessage({ error: String(e) })
  }
}
