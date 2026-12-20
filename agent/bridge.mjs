import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'

const secret = () => randomBytes(16).toString('base64url')
const proof = (key, role, origin, client, server) =>
  createHmac('sha256', key)
    .update(JSON.stringify(['cutroom/1', role, origin, client, server]))
    .digest('hex')

export function validateOrigin(origin) {
  const url = new URL(origin)
  if (
    url.origin !== origin ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    )
  )
    throw Error('Use the exact HTTPS editor origin or a localhost origin, without path or trailing slash.')
  return origin
}

// One listener per agent process. No HTTP tool endpoint, no shared relay and no file access.
export class Bridge {
  clients = new Map()
  waits = new Set()
  pending = new Map()
  session = 'offline'
  sequence = 0
  status = 'offline'
  current = null
  server = null
  socket = null
  timer = null
  ping = null
  onChange = () => {}
  async pair(origin) {
    validateOrigin(origin)
    if (this.server) throw Error('Disconnect the current session before pairing again.')
    const key = secret()
    const server = (this.server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      maxPayload: 8 * 1024 * 1024,
      perMessageDeflate: false,
      verifyClient: ({ origin: o, req }) =>
        o === origin &&
        req.url === '/cutroom-v1' &&
        req.headers.host === '127.0.0.1:' + server.address()?.port &&
        !this.socket &&
        this.clients.size < 4,
    }))
    try {
      await new Promise((yes, no) => {
        server.once('listening', yes)
        server.once('error', no)
      })
    } catch (error) {
      this.stop('listener error')
      throw error
    }
    if (this.server !== server) throw Error('Pairing cancelled')
    server.on('error', () => {
      if (this.server === server) this.stop('listener error')
    })
    this.status = 'pairing'
    this.session = randomUUID()
    this.sequence = 0
    this.current = null
    this.timer = setTimeout(() => this.stop('pairing expired'), 180000)
    const address = server.address()
    server.on('connection', (ws) => {
      const nonce = secret()
      let expected
      const timeout = setTimeout(() => ws.terminate(), 8000)
      this.clients.set(ws, timeout)
      ws.on('error', () => ws.terminate())
      ws.on('close', () => {
        clearTimeout(timeout)
        this.clients.delete(ws)
        if (ws === this.socket) this.stop('editor disconnected')
      })
      ws.on('message', (raw, binary) => {
        try {
          if (this.server !== server || binary || (!this.socket && raw.length > 512)) return ws.terminate()
          const m = JSON.parse(raw.toString())
          if (this.socket === ws) {
            this.receive(m)
            return
          }
          if (this.socket) return ws.terminate()
          if (
            !expected &&
            m.type === 'hello' &&
            typeof m.nonce === 'string' &&
            /^[a-f0-9]{32}$/.test(m.nonce)
          ) {
            expected = proof(key, 'editor', origin, m.nonce, nonce)
            ws.send(
              JSON.stringify({
                type: 'challenge',
                nonce,
                proof: proof(key, 'agent', origin, m.nonce, nonce),
              }),
            )
            return
          }
          if (
            !expected ||
            m.type !== 'verify' ||
            typeof m.proof !== 'string' ||
            m.proof.length !== 64 ||
            !timingSafeEqual(Buffer.from(expected), Buffer.from(m.proof))
          )
            return ws.terminate()
          clearTimeout(timeout)
          this.socket = ws
          for (const other of server.clients) if (other !== ws) other.terminate()
          clearTimeout(this.timer)
          this.timer = setTimeout(() => this.stop('session expired'), 2 * 60 * 60 * 1000)
          let alive = true
          ws.on('pong', () => {
            alive = true
          })
          this.ping = setInterval(() => {
            if (!alive) return this.stop('editor timed out')
            alive = false
            ws.ping()
          }, 20000)
          ws.send(JSON.stringify({ type: 'paired' }))
        } catch {
          ws.terminate()
        }
      })
    })
    this.changed()
    return {
      origin,
      code: address.port + '-' + key,
      expiresInSeconds: 180,
      cursor: this.cursor(),
      instructions: 'Paste this code into Connect Agent in the intended tab. Never put it in a URL.',
    }
  }
  cursor() {
    return this.session + ':' + this.sequence
  }
  snapshot() {
    return { status: this.status, cursor: this.cursor(), event: this.current }
  }
  changed() {
    this.sequence++
    for (const wake of this.waits) wake()
    this.onChange(this.snapshot())
  }
  receive(m) {
    if (m.type === 'change') {
      this.status = 'connected'
      this.current = m.event
      this.changed()
    } else if (m.type === 'result') {
      const pending = this.pending.get(m.id)
      if (!pending) return
      this.pending.delete(m.id)
      clearTimeout(pending.timer)
      if (m.error) pending.reject(Error(m.error))
      else pending.resolve(m.data)
    }
  }
  wait(cursor, seconds = 25, signal) {
    if (cursor !== this.cursor() || !this.server) return Promise.resolve(this.snapshot())
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 45 || this.waits.size >= 8)
      throw Error('Use 1–45 seconds with at most eight active waits.')
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waits.delete(done)
        signal?.removeEventListener('abort', done)
        resolve(this.snapshot())
      }
      const timer = setTimeout(done, seconds * 1000)
      this.waits.add(done)
      signal?.addEventListener('abort', done, { once: true })
      if (signal?.aborted) done()
    })
  }
  request(method, args = {}) {
    const ws = this.socket
    if (!ws || ws.readyState !== WebSocket.OPEN || this.status !== 'connected')
      throw Error('No paired editor')
    if (this.pending.size >= 8) throw Error('Too many requests')
    const id = randomUUID()
    const message = JSON.stringify({ type: 'request', id, method, args })
    if (Buffer.byteLength(message) > 256 * 1024) throw Error('Request too large')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(Error('Timed out. Check the editor before retrying.'))
      }, 120000)
      this.pending.set(id, { timer, resolve, reject })
      ws.send(message)
    })
  }
  stop(reason = 'disconnected') {
    clearTimeout(this.timer)
    clearInterval(this.ping)
    const server = this.server
    this.server = null
    this.socket = null
    for (const [ws, timer] of this.clients) {
      clearTimeout(timer)
      ws.terminate()
    }
    this.clients.clear()
    server?.close()
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(Error(reason))
    }
    this.pending.clear()
    this.current = null
    this.status = reason
    this.changed()
  }
}
