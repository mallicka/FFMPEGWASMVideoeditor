import { create } from 'zustand'
import { lengthOf, type Project } from './model'
import { clock, notify, observe, state, useStore } from './store'
import { requireRevision, revision } from './review'
import { batchable, editorTools, transaction, type EditStep } from './webmcp'

type Connection = {
  status: 'idle' | 'pairing' | 'connected'
  frames: boolean
  activity: string
  error?: string
}
const idle: Connection = { status: 'idle', frames: false, activity: '' }
export const useConnection = create<Connection>(() => idle)
const update = useConnection.setState
let closeSession: ((reason?: string) => void) | undefined
export function disconnectAgent() {
  closeSession?.()
}

export function pairingParts(code: string) {
  const match = /^(\d{4,5})-([A-Za-z0-9_-]{22})$/.exec(code.trim())
  if (!match || +match[1] < 1024 || +match[1] > 65535)
    throw Error('Paste the complete pairing code from your local agent.')
  return { port: +match[1], key: match[2] }
}
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('')
async function prove(key: string, role: string, client: string, server: string) {
  const enc = new TextEncoder()
  const hmac = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(
    await crypto.subtle.sign(
      'HMAC',
      hmac,
      enc.encode(JSON.stringify(['cutroom/1', role, location.origin, client, server])),
    ),
  )
}

// Render off the user's playhead in an isolated worker, never expose source blobs or a screen capture.
async function frame(p: Project, time: number, signal: AbortSignal) {
  const canvas = document.createElement('canvas')
  const worker = new Worker(new URL('./workers/preview.worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout>
  let cancel: () => void
  return new Promise<{ jpeg: string }>((resolve, reject) => {
    cancel = () => reject(Error('Frame cancelled or timed out'))
    timer = setTimeout(cancel, 20000)
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = ({ data }) => {
      const bitmap = data.bitmap as ImageBitmap | undefined
      if (!bitmap) {
        reject(Error('Could not render frame'))
        return
      }
      try {
        const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.round(bitmap.width * scale)
        canvas.height = Math.round(bitmap.height * scale)
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        resolve({ jpeg: canvas.toDataURL('image/jpeg', 0.78).split(',')[1] })
      } catch (e) {
        reject(e)
      } finally {
        bitmap.close()
      }
    }
    worker.onerror = cancel
    worker.postMessage({ project: p, time })
  }).finally(() => {
    worker.terminate()
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  })
}

// Deliberately smaller than the in-page WebMCP surface. No arbitrary tool dispatch.
export async function agentCall(
  method: string,
  args: Record<string, unknown>,
  frames: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const tools = editorTools()
  const read = async (name: string, input: Record<string, unknown>) => {
    const answer = await tools.find((t) => t.name === name)!.execute(input)
    const payload = JSON.parse(answer.content[0].text)
    if (answer.isError) throw Error(payload.error)
    return payload
  }
  const p = state().p
  switch (method) {
    case 'actions':
      return tools
        .filter((t) => batchable.has(t.name))
        .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    case 'snapshot': {
      const [timeline, review] = await Promise.all([
        read('get_timeline_state', {}),
        read('get_review_state', { sinceVersion: args.sinceVersion }),
      ])
      if (state().p !== p) throw Error('Timeline changed, refresh the snapshot.')
      // Expose editable properties, never asset URLs, buffers, history or transcript word arrays.
      timeline.markers = p.markers
      timeline.background = p.bg
      for (const [index, c] of p.clips.entries()) {
        const out = timeline.clips[index]
        for (const k of [
          'x',
          'y',
          'scale',
          'opacity',
          'rotation',
          'reverse',
          'freeze',
          'flipX',
          'flipY',
          'fit',
          'brightness',
          'contrast',
          'saturation',
          'exposure',
          'look',
          'chroma',
          'keyColor',
          'muted',
          'ease',
          'zoomKeys',
        ] as const)
          out[k] = c[k]
        if (c.text != null)
          for (const k of [
            'text',
            'font',
            'size',
            'color',
            'pill',
            'align',
            'shadow',
            'outline',
            'captionPreset',
            'highlightColor',
          ] as const)
            out[k] = c[k]
        if (Object.keys(c.keys).length) out.keys = c.keys
        if (c.crop.some(Boolean)) out.crop = c.crop
      }
      return { timeline, review, frames }
    }
    case 'propose': {
      if (typeof args.label !== 'string' || !args.label.trim() || typeof args.revision !== 'string')
        throw Error('Provide revision and a proposal label.')
      return transaction(args.label.slice(0, 120), args.steps as EditStep[], args.revision, true, { signal })
    }
    case 'note':
      if (state().proposal) throw Error('Wait for the pending decision before adding a note.')
      if (typeof args.time !== 'number') throw Error('Specify a timeline time')
      return read('review_note', { revision: args.revision, time: args.time, text: args.text })
    case 'frame': {
      if (!frames) throw Error('Frame sharing is off.')
      requireRevision(args.revision)
      if (
        typeof args.time !== 'number' ||
        !Number.isFinite(args.time) ||
        args.time < 0 ||
        args.time > lengthOf(p)
      )
        throw Error('Invalid frame time')
      const result = await frame(p, args.time, signal)
      requireRevision(args.revision)
      return result
    }
    default:
      throw Error('Method unavailable in a paired session.')
  }
}

export function connectAgent(code: string, frames: boolean) {
  if (closeSession) throw Error('A session is already open.')
  const { port, key } = pairingParts(code)
  const project = state().p.id
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)).buffer)
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/cutroom-v1')
  const controller = new AbortController()
  const { signal } = controller
  let stage: 'hello' | 'verifying' | 'verified' | 'paired' = 'hello'
  let busy = false,
    debounce: number | undefined,
    last = ''
  const deadline = window.setTimeout(
    () => close('Pairing timed out. Check the code and local network permission.'),
    25000,
  )
  const unsubscribe = useStore.subscribe((s, prev) => {
    if (s.p.id !== project) {
      close('Project changed. Agent disconnected.')
      return
    }
    if (
      s.p !== prev.p ||
      s.selected !== prev.selected ||
      s.proposal !== prev.proposal ||
      s.lastDecision !== prev.lastDecision ||
      s.rate !== prev.rate
    )
      schedule()
  })
  const unobserve = observe(() => {
    if (!state().rate) schedule()
  })
  function send(value: unknown) {
    if (signal.aborted || socket.readyState !== WebSocket.OPEN) return
    const message = JSON.stringify(value)
    if (new TextEncoder().encode(message).length > 7_000_000) throw Error('Response too large')
    socket.send(message)
  }
  function schedule() {
    if (stage !== 'paired' || debounce !== undefined) return
    debounce = window.setTimeout(() => {
      debounce = undefined
      publish()
    }, 125)
  }
  function publish() {
    const { p, proposal, lastDecision, selected } = state()
    if (signal.aborted || p.id !== project) return
    const event = {
      revision: revision(p),
      selected,
      playhead: Math.round(clock.time * 100) / 100,
      openNotes: p.notes?.filter((n) => !n.resolved).length ?? 0,
      proposalId: proposal?.id,
      lastDecision,
      frames,
    }
    const token = JSON.stringify(event)
    if (token === last) return
    last = token
    send({ type: 'change', event })
  }
  function close(reason?: string) {
    if (signal.aborted) return
    controller.abort()
    clearTimeout(deadline)
    clearTimeout(debounce)
    unsubscribe()
    unobserve()
    window.removeEventListener('pagehide', leave)
    socket.close()
    closeSession = undefined
    update({ ...idle, error: reason })
    if (reason) notify(reason)
  }
  const leave = () => close()
  closeSession = close
  window.addEventListener('pagehide', leave)
  update({ status: 'pairing', frames, error: undefined, activity: 'Verifying local agent…' })
  socket.onclose = () =>
    close(
      stage === 'paired'
        ? 'Agent disconnected.'
        : 'Pairing failed. Check the code, editor origin and local network permission.',
    )
  socket.onopen = () => send({ type: 'hello', nonce })
  socket.onmessage = async ({ data }) => {
    if (signal.aborted) return
    try {
      if (typeof data !== 'string' || data.length > 262144) throw Error()
      const m = JSON.parse(data)
      if (
        stage === 'hello' &&
        m.type === 'challenge' &&
        typeof m.nonce === 'string' &&
        m.nonce.length === 22
      ) {
        stage = 'verifying'
        if ((await prove(key, 'agent', nonce, m.nonce)) !== m.proof) throw Error()
        const proof = await prove(key, 'editor', nonce, m.nonce)
        stage = 'verified'
        send({ type: 'verify', proof })
        return
      }
      if (stage === 'verified' && m.type === 'paired') {
        stage = 'paired'
        clearTimeout(deadline)
        update({ status: 'connected', activity: 'Waiting for agent' })
        notify('Agent connected to this project')
        publish()
        return
      }
      if (stage !== 'paired' || m.type !== 'request' || typeof m.id !== 'string') throw Error()
      if (busy) {
        send({ type: 'result', id: m.id, error: 'Another request is active' })
        return
      }
      busy = true
      try {
        const result = await agentCall(m.method, m.args ?? {}, frames, signal)
        if (signal.aborted) return
        publish()
        send({ type: 'result', id: m.id, data: result })
        const label = (
          {
            actions: 'Read available edits',
            snapshot: 'Read timeline and notes',
            note: 'Posted a note',
            frame: 'Viewed a frame',
            propose: 'Prepared an edit',
          } as Record<string, string>
        )[m.method]
        update({ activity: label + ' · ' + new Date().toLocaleTimeString() })
      } catch (e) {
        send({
          type: 'result',
          id: m.id,
          error: e instanceof Error ? e.message : 'Could not complete request',
        })
      } finally {
        busy = false
      }
    } catch {
      close('Could not verify the local agent. Start a new pairing.')
    }
  }
}
