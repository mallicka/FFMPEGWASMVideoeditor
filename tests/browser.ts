// Run on the local Vite test route only. Synthetic media never requests device access.
import { capture } from '../src/engine/import'
import { readFile, remove } from '../src/engine/files'
import { openInput } from '../src/engine/containers'
import { state, ui } from '../src/store'
import { blank, clip, uid, type Project, type Settings } from '../src/model'
import { CanvasSink, AudioSampleSink } from 'mediabunny'
const output = document.querySelector('pre')!
function report(s: string) {
  output.textContent += s + '\n'
}
function check(ok: unknown, s: string) {
  if (!ok) throw Error(s)
  report('PASS ' + s)
}
const delay = (n: number) => new Promise((r) => setTimeout(r, n))
async function exportProject(p: Project, format: Settings['format']) {
  const worker = new Worker(new URL('../src/workers/export.worker.ts', import.meta.url), { type: 'module' })
  const temp = uid()
  try {
    const file = await new Promise<File>((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.done) resolve(data.file)
        if (data.error) reject(Error(data.error))
      }
      worker.onerror = (e) => reject(Error(e.message))
      worker.postMessage({ p, s: { format, quality: 0.45, resolution: 540, fps: 30 }, temp })
    })
    const input = openInput(file)
    try {
      const v = await input.getPrimaryVideoTrack(),
        a = await input.getPrimaryAudioTrack()
      check(a && (await a.canDecode()), format + ' audio decodes')
      if (format !== 'wav') {
        check(v && (await v.canDecode()), format + ' video decodes')
        const frame = await new CanvasSink(v!, { width: 96 }).getCanvas(0.45)
        const color = frame?.canvas.getContext('2d')?.getImageData(12, 20, 1, 1).data
        check(color && color[0] > 150 && color[2] < 70, format + ' output contains the red camera frame')
      }
      check(Math.abs((await input.computeDuration()) - p.clips[0].duration) < 0.12, format + ' duration')
      const sample = await new AudioSampleSink(a!).getSample(0.5)
      if (!sample) throw Error('Missing audio sample')
      const data = new Float32Array(sample.numberOfFrames)
      sample.copyTo(data, { planeIndex: 0, format: 'f32-planar' })
      sample.close()
      check(
        data.some((x) => x > 0.05),
        format + ' audio has signal',
      )
    } finally {
      input.dispose()
    }
  } finally {
    worker.terminate()
    await remove(temp)
  }
}
async function run() {
  const ctx = new AudioContext()
  await ctx.resume()
  const sound = ctx.createOscillator()
  const dest = ctx.createMediaStreamDestination()
  sound.connect(dest)
  sound.start()
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const draw = canvas.getContext('2d')!
  const stream = canvas.captureStream(30),
    screen = canvas.captureStream(30)
  const timer = setInterval(() => {
    draw.fillStyle = '#fc120a'
    draw.fillRect(0, 0, 640, 360)
    draw.fillStyle = 'white'
    draw.fillText(String(performance.now()), 100, 140)
  }, 30)
  stream.addTrack(dest.stream.getAudioTracks()[0])
  // Only this disposable test document sees this implementation.
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    value: async () => stream,
    configurable: true,
  })
  Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
    value: async () => screen,
    configurable: true,
  })
  ui({ p: blank('Synthetic'), ready: false })
  try {
    const rec = await capture('Screen', true, () => {}, true)
    await delay(1550)
    await rec.stop()
    const p = state().p,
      a = p.assets[0]
    check(a?.type === 'video' && a.audio && a.duration > 1, 'recorded video with audio')
    check(a.thumb && a.wave?.some((v) => v > 0.1), 'thumbnail and waveform')
    check(p.clips[0].asset === a.id, 'recording inserted into timeline')
    check(
      p.clips.length === 2 && p.clips[0].track !== p.clips[1].track && p.clips[0].start === p.clips[1].start,
      'separate synchronized camera overlay',
    )
    const original = openInput(await readFile(a))
    try {
      check((await original.getPrimaryVideoTrack()) !== null, 'OPFS original readable')
    } finally {
      original.dispose()
    }
    p.clips.push(clip('titles', 0.1, 1, { text: 'Test', size: 100 }))
    for (const format of ['mp4', 'webm', 'wav'] as const) await exportProject(p, format)
  } finally {
    clearInterval(timer)
    stream.getTracks().forEach((t) => t.stop())
    await ctx.close()
    for (const a of state().p.assets) await remove(a.id)
  }
}
document.querySelector('button')!.onclick = async (e) => {
  ;(e.target as HTMLButtonElement).disabled = true
  try {
    await run()
    report('DONE')
  } catch (e) {
    report('FAIL ' + String(e) + ' ' + state().notice)
  }
  output.className = 'done'
}
