import { env, pipeline } from '@huggingface/transformers'
env.allowLocalModels = false
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1
const load = async (gpu: boolean) => {
  if (gpu && !(await navigator.gpu?.requestAdapter())?.features.has('shader-f16'))
    throw Error('WebGPU unavailable')
  let percent = -1
  self.postMessage({ backend: gpu ? 'Qwen3 1.7B · WebGPU' : 'Qwen3 0.6B · CPU' })
  return pipeline(
    'text-generation',
    gpu ? 'onnx-community/Qwen3-1.7B-ONNX' : 'onnx-community/Qwen3-0.6B-ONNX',
    {
      device: gpu ? 'webgpu' : 'wasm',
      dtype: gpu ? 'q4f16' : 'int8',
      session_options: { enableCpuMemArena: false, enableMemPattern: false, graphOptimizationLevel: 'basic' },
      progress_callback: (event) => {
        if (
          event.status === 'progress' &&
          event.file.endsWith('.onnx') &&
          percent !== Math.round(event.progress)
        ) {
          percent = Math.round(event.progress)
          self.postMessage({ status: 'Loading weights · ' + Math.round(event.progress) + '%' })
        }
      },
    },
  )
}
let model: ReturnType<typeof load> | undefined
self.onmessage = async ({ data }) => {
  try {
    const pipe = await (model ??= load(!!data.gpu))
    if (!data.prompt) {
      self.postMessage({ ready: true })
      return
    }
    const system =
      'You translate video editing requests to JSON. For commands always output a JSON array of actions. For questions answer in plain text. Never claim changes were applied. Actions: zoom(scale,duration,x,y), title(text,duration), sound(name), transition(name), trim(head,tail), normalize, pauses, captions, highlight. Optional at is a timeline second; default is the playhead. Focus x,y from 0 to 1. Context: ' +
      JSON.stringify(data.context)
    const out = await pipe(
      [
        { role: 'system', content: system },
        ...data.history,
        { role: 'user', content: 'Add a pop at 4 seconds and zoom in for 3 seconds' },
        {
          role: 'assistant',
          content: '[{"action":"sound","name":"Pop","at":4},{"action":"zoom","scale":1.5,"duration":3}]',
        },
        { role: 'user', content: 'Generate kinetic captions' },
        { role: 'assistant', content: '[{"action":"captions"},{"action":"highlight"}]' },
        { role: 'user', content: data.prompt + ' /no_think' },
      ],
      { max_new_tokens: 160, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } },
    )
    const text = String(out[0].generated_text.at(-1)?.content ?? '')
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .trim()
    if (/<\/?think>/i.test(text)) throw Error('Incomplete response. Try a shorter instruction.')
    const start = text.indexOf('['),
      finish = text.lastIndexOf(']')
    if (start < 0 && text && !text.includes('{')) {
      self.postMessage({ result: { reply: text, actions: [] } })
      return
    }
    if (start < 0 || finish < start) throw Error('Incomplete plan. Try a shorter instruction.')
    const actions = JSON.parse(text.slice(start, finish + 1))
    self.postMessage({
      result: {
        reply: actions.length ? 'Proposed ' + actions.length + ' actions.' : 'No actions proposed.',
        actions,
      },
    })
  } catch (e) {
    self.postMessage({ error: String(e), planning: !!data.prompt })
  }
}
