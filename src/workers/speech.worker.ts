import { mix, rate, mono } from '../engine/audio'
import { findPauses, type Project, speechWords } from '../model'
self.onmessage = async ({
  data: { p, threshold, min, mode },
}: MessageEvent<{ p: Project; threshold: number; min: number; mode: string }>) => {
  try {
    if (mode === 'peak') {
      const c = p.clips[0]
      let peak = 0
      for (let i = 0; i < c.duration; i++) {
        const samples = await mix(p, c.start + i, rate)
        for (const v of samples) peak = Math.max(peak, Math.abs(v))
      }
      self.postMessage({ peak })
      return
    }
    const data = await mono(p)
    if (mode === 'silence') {
      const rms: number[] = []
      for (let i = 0; i < data.length; i += 320) {
        let sum = 0
        for (let j = i; j < Math.min(i + 320, data.length); j++) sum += data[j] ** 2
        rms.push(Math.sqrt(sum / 320))
      }
      const ranges = findPauses(rms, 0.02, 10 ** (threshold / 20), min, 0)
      const clipDur = p.clips[0]?.duration ?? Infinity
      self.postMessage({
        ranges: ranges
          .map(([s, e]) => [s, Math.min(e, clipDur)] as [number, number])
          .filter(([s, e]) => s < e),
      })
      return
    }
    const { pipeline, env } = await import('@huggingface/transformers')
    env.allowLocalModels = false
    const status = (message: string) => self.postMessage({ message })
    status('Loading Whisper…')
    const load = (device: 'wasm' | 'webgpu') =>
      pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
        device,
        dtype: device === 'webgpu' ? 'fp32' : 'q8',
        progress_callback: (event) => {
          if (event.status === 'progress' && event.file.endsWith('.onnx'))
            status('Loading model · ' + Math.round(event.progress) + '%')
        },
      })
    const gpu = await navigator.gpu?.requestAdapter().catch(() => null)
    const transcribe = async (device: 'webgpu' | 'wasm') => {
      const whisper = await load(device)
      status('Transcribing on device…')
      try {
        return await whisper(data, { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 })
      } finally {
        await whisper.dispose()
      }
    }
    const result = gpu ? await transcribe('webgpu').catch(() => transcribe('wasm')) : await transcribe('wasm')
    const chunks = ('chunks' in result ? result.chunks : []) as {
      text: string
      timestamp: [number, number | null]
    }[]
    const words = speechWords(chunks, data)
    self.postMessage({ words })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
