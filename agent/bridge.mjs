import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { TrustStore } from './trust.mjs'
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
  constructor(root) {
    this.root = root
  }
  async pair(origin) {
    validateOrigin(origin)
    if (this.server) throw Error('Disconnect the current session before pairing again.')
    this.trust = new TrustStore(origin, this.root)
    const known = this.trust.read()
    let key = secret()
    let grant
    let sessionEnd = 0
    const server = (this.server = new WebSocketServer({
      host: '127.0.0.1',
      port: known.at(-1)?.port ?? 0,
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
      let expected, mode, deviceId, issuedKey, remembered
      let resumable = false
      const timeout = setTimeout(() => ws.terminate(), 8000)
      this.clients.set(ws, timeout)
      ws.on('error', () => ws.terminate())
      ws.on('close', (code) => {
        clearTimeout(timeout)
        this.clients.delete(ws)
        if (ws !== this.socket) return
        if (code === 4001 && grant?.remember) {
          try {
            this.trust.forget(grant.id)
          } catch {
            this.stop('could not remove trusted device')
            return
          }
        }
        if (!resumable || code === 4000 || code === 4001) {
          this.stop('editor disconnected')
          return
        }
        this.socket = null
        this.current = null
        clearInterval(this.ping)
        clearTimeout(this.timer)
        this.rejectPending('Connection interrupted. Check the timeline before retrying.')
        this.status = 'reconnecting'
        this.timer = setTimeout(
          () => this.stop('reconnect expired'),
          Math.max(0, Math.min(120000, sessionEnd - Date.now())),
        )
        this.changed()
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
            mode = m.mode
            deviceId = m.deviceId
            if (mode !== undefined) {
              if (
                !['session', 'remember', 'resume'].includes(mode) ||
                typeof deviceId !== 'string' ||
                !/^[a-f0-9]{32}$/.test(deviceId)
              )
                return ws.terminate()
              resumable = true
            }
            let credential = key
            if (mode === 'resume') {
              const saved = grant ?? this.trust.read().find((d) => d.id === deviceId)
              if (!saved || saved.id !== deviceId || saved.expires <= Date.now()) return ws.terminate()
              credential = saved.key
              remembered = saved
            } else if (!key || grant) return ws.terminate()
            const sign = (role) =>
              proof(credential, resumable ? [role, mode, deviceId] : role, origin, m.nonce, nonce)
            expected = sign('editor')
            if (resumable && !remembered) issuedKey = sign('grant')
            ws.send(JSON.stringify({ type: 'challenge', nonce, proof: sign('agent') }))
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
          if (resumable) {
            const remember = mode === 'remember'
            const next = remembered ?? {
              id: deviceId,
              key: issuedKey,
              port: address.port,
              remember,
              expires: Date.now() + (remember ? 30 * 86400000 : 7200000),
            }
            if (remember) this.trust.add(next)
            grant = next
          }
          key = null
          this.socket = ws
          for (const other of server.clients) if (other !== ws) other.terminate()
          clearTimeout(this.timer)
          sessionEnd ||= Math.min(Date.now() + 7200000, grant?.expires ?? Infinity)
          this.timer = setTimeout(() => this.stop('session expired'), Math.max(0, sessionEnd - Date.now()))
          let alive = true
          ws.on('pong', () => {
            alive = true
          })
          this.ping = setInterval(() => {
            if (!alive) return ws.terminate()
            alive = false
            ws.ping()
          }, 20000)
          ws.send(
            JSON.stringify({ type: 'paired', ...(grant ? { sessionEnd, expires: grant.expires } : {}) }),
          )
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
      trustedDevices: known.length,
      instructions: known.length
        ? 'Choose Reconnect in the original project, or pair a new device with this code.'
        : 'Paste this code into Connect Agent in the intended tab. Never put it in a URL.',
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
      pending.cleanup()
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
  request(method, args = {}, signal) {
    signal?.throwIfAborted()
    const ws = this.socket
    if (!ws || ws.readyState !== WebSocket.OPEN || this.status !== 'connected')
      throw Error('No paired editor')
    if (this.pending.size >= 8) throw Error('Too many requests')
    const id = randomUUID()
    const message = JSON.stringify({ type: 'request', id, method, args })
    if (Buffer.byteLength(message) > 256 * 1024) throw Error('Request too large')
    return new Promise((resolve, reject) => {
      const cancel = (reason) => {
        if (!this.pending.delete(id)) return
        cleanup()
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'cancel', id }))
        reject(reason)
      }
      const abort = () => cancel(signal.reason)
      const timer = setTimeout(() => cancel(Error('Timed out. Check the editor before retrying.')), 120000)
      const cleanup = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      this.pending.set(id, { cleanup, resolve, reject })
      signal?.addEventListener('abort', abort, { once: true })
      ws.send(message)
    })
  }
  rejectPending(reason) {
    for (const p of this.pending.values()) {
      p.cleanup()
      p.reject(Error(reason))
    }
    this.pending.clear()
  }
  stop(reason = 'disconnected') {
    clearTimeout(this.timer)
    clearInterval(this.ping)
    const server = this.server
    this.server = null
    this.socket = null
    for (const [ws, timer] of this.clients) {
      clearTimeout(timer)
      if (ws.readyState === WebSocket.OPEN) ws.close(4000)
      else ws.terminate()
    }
    this.clients.clear()
    server?.close()
    this.rejectPending(reason)
    this.current = null
    this.status = reason
    this.changed()
  }
}
