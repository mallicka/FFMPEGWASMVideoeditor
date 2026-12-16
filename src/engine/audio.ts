import { AudioSampleSink, type Input } from 'mediabunny'
import { audioOn, clamp, end, gain, sourceAt, type Asset, type Project } from '../model'
import { readFile } from './files'
import { openInput } from './containers'
export const rate = 48000
const block = 2
// Decode bounded PCM windows. Two seconds covers an entire playback request even at high shuttle rates.
const inputs = new Map<string, { input: Input; sink: AudioSampleSink }>()
const cache = new Map<string, Float32Array[]>()
async function decode(a: Asset, index: number) {
  const key = a.id + ':' + index,
    hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  let source = inputs.get(a.id)
  if (!source) {
    const input = openInput(await readFile(a)),
      track = await input.getPrimaryAudioTrack()
    if (!track) throw Error('No audio in ' + a.name)
    source = { input, sink: new AudioSampleSink(track) }
    inputs.set(a.id, source)
    if (inputs.size > 16) {
      const [k, v] = inputs.entries().next().value!
      v.input.dispose()
      inputs.delete(k)
    }
  }
  const start = index * block
  const out = [new Float32Array(block * rate), new Float32Array(block * rate)]
  for await (const s of source.sink.samples(start, start + block)) {
    try {
      const samples = new Float32Array(s.numberOfFrames)
      for (let ch = 0; ch < 2; ch++) {
        if (ch < s.numberOfChannels) s.copyTo(samples, { format: 'f32-planar', planeIndex: ch })
        const begin = Math.round((s.timestamp - start) * rate),
          limit = Math.min(out[ch].length, Math.round((s.timestamp + s.duration - start) * rate))
        for (let j = Math.max(0, begin); j < limit; j++) {
          const x = ((j - begin) * s.sampleRate) / rate,
            i = Math.min(samples.length - 1, Math.floor(x))
          out[ch][j] = samples[i] + ((samples[i + 1] ?? samples[i]) - samples[i]) * (x - i)
        }
      }
    } finally {
      s.close()
    }
  }
  cache.set(key, out)
  if (cache.size > 28) cache.delete(cache.keys().next().value!)
  return out
}
export async function mix(p: Project, t: number, n: number, speed = 1) {
  const until = t + (speed * n) / rate
  const out = new Float32Array(n * 2)
  for (const c of p.clips) {
    if (c.start >= Math.max(t, until) || end(c) < Math.min(t, until) || !audioOn(p, c)) continue
    const a = p.assets.find((a) => a.id === c.asset)
    if (!a?.audio) continue
    const volume = (p.tracks.find((r) => r.id === c.track)?.gain ?? 100) / 100
    let last = -1,
      planes: Float32Array[] = []
    for (let i = 0; i < n; i++) {
      const local = t + (i * speed) / rate - c.start
      if (local < 0 || local >= c.duration) continue
      const seconds = sourceAt(c, local),
        idx = Math.floor(seconds / block)
      if (idx < 0 || seconds >= a.duration) continue
      if (idx !== last) {
        planes = await decode(a, idx)
        last = idx
      }
      const j = Math.min(planes[0].length - 1, Math.floor((seconds - idx * block) * rate)),
        g = gain(c, local) * volume
      out[i * 2] += planes[0][j] * g
      out[i * 2 + 1] += planes[1][j] * g
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = clamp(out[i], -1, 1)
  return out
}
export async function mono(p: Project) {
  const c = p.clips[0],
    output = new Float32Array(Math.ceil(c.duration * 16000))
  for (let i = 0; i < output.length; i += 16000) {
    const buf = await mix(p, c.start + i / 16000, rate)
    for (let j = 0; j < 16000 && j + i < output.length; j++) {
      let s = 0
      for (let k = 0; k < 6; k++) s += buf[j * 6 + k]
      output[i + j] = s / 6
    }
  }
  return output
}
