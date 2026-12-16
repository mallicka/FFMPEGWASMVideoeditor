import { clock, notify, observe, seek, state, tick, ui, useStore } from '../store'
import { lengthOf, type Project } from '../model'
const rate = 48000,
  n = 9600
let context: AudioContext | undefined, master: GainNode
const playing = new Set<AudioBufferSourceNode>()
let generation = 0
const audio = new Worker(new URL('../workers/audio.worker.ts', import.meta.url), { type: 'module' })
function transport() {
  const { p, rate: speed, volume } = state()
  const id = ++generation
  for (const s of playing) s.stop()
  playing.clear()
  if (!speed) return
  if (!context) {
    context = new AudioContext()
    master = context.createGain()
    master.connect(context.destination)
  }
  const ctx = context
  master.gain.value = volume
  void ctx.resume()
  const start = clock.time,
    limit = lengthOf(p)
  let scheduled = 0,
    base = 0
  function loop() {
    if (generation !== id) return
    const t = start + Math.max(0, ctx.currentTime - base) * speed
    if ((speed > 0 && t >= limit) || (speed < 0 && t <= 0)) {
      seek(speed > 0 ? limit : 0)
      return
    }
    tick(t)
    requestAnimationFrame(loop)
  }
  function request() {
    if (generation !== id) return
    const t = start + speed * scheduled
    if ((speed > 0 && t >= limit) || (speed < 0 && t <= 0)) return
    audio.postMessage({ p: scheduled === 0 ? p : undefined, id, t, n, speed })
  }
  audio.onmessage = ({ data }) => {
    if (data.id !== id || generation !== id) return
    if (!scheduled) {
      base = ctx.currentTime + 0.035
      requestAnimationFrame(loop)
    }
    if (data.error) {
      notify(data.error)
      ui({ rate: 0 })
      return
    }
    const buf = ctx.createBuffer(2, n, rate)
    for (let i = 0; i < 2; i++) {
      const plane = buf.getChannelData(i)
      for (let j = 0; j < n; j++) plane[j] = data.samples[j * 2 + i]
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(master)
    const when = base + scheduled
    if (when + n / rate > ctx.currentTime) {
      src.start(Math.max(when, ctx.currentTime), Math.max(0, ctx.currentTime - when))
      playing.add(src)
      src.onended = () => playing.delete(src)
    }
    scheduled += n / rate
    setTimeout(request, Math.max(0, base + scheduled - ctx.currentTime - 0.6) * 1000)
  }
  request()
}
useStore.subscribe((s, prev) => {
  if (s.rate !== prev.rate || (s.rate && s.p !== prev.p)) transport()
  if (master) master.gain.value = s.volume
})
export const textBoxes: Record<string, number[]> = {}
export function connect(canvas: HTMLCanvasElement) {
  const worker = new Worker(new URL('../workers/preview.worker.ts', import.meta.url), { type: 'module' })
  const ctx = canvas.getContext('bitmaprenderer')!
  let busy = false,
    dirty = false,
    project: Project | undefined
  const draw = () => {
    if (busy) {
      dirty = true
      return
    }
    const p = state().p
    busy = true
    dirty = false
    worker.postMessage({ time: clock.time, project: project === p ? undefined : p })
    project = p
  }
  worker.onmessage = ({ data }) => {
    busy = false
    if (data.error) {
      if (!state().rate) notify(data.error)
    } else {
      const b = data.bitmap as ImageBitmap
      if (canvas.width !== b.width || canvas.height !== b.height) {
        canvas.width = b.width
        canvas.height = b.height
      }
      ctx.transferFromImageBitmap(b)
      if (state().gpu !== data.gpu) ui({ gpu: data.gpu })
      Object.assign(textBoxes, data.boxes)
      canvas.dispatchEvent(new Event('rendered'))
    }
    if (dirty) draw()
  }
  worker.onerror = (e) => notify(e.message || 'Preview worker failed')
  const unsub = useStore.subscribe((s, last) => {
    if (s.p !== last.p) draw()
  })
  const stop = observe(draw)
  return () => {
    worker.terminate()
    unsub()
    stop()
  }
}
